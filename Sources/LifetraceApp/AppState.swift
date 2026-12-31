import AppKit
import ApplicationServices
import Foundation
import LifetraceCore
import LifetraceDaemon
import SwiftUI

struct DashboardSnapshot: Equatable {
    var recordedDays: Int = 0
    var firstDay: String? = nil
    var totalRecords: Int64 = 0
    var totalEvents: Int64 = 0
    var totalSources: Int64 = 0
    var todayRecords: Int64 = 0
    var todayEvents: Int64 = 0
    var todaySources: Int64 = 0
    var todayActiveSeconds: Double = 0
    var todaySwitches: Int = 0
    var todayDeepFocusBlocks: Int = 0
    var storageBytes: Int64 = 0
    var memoryMB: Double = 0
    var cpuAvgPct: Double = 0
    var lastUpdated: Date? = nil
}

@MainActor
final class AppState: ObservableObject {
    @Published var running = false
    @Published var paused = false
    @Published var idleAway = false
    @Published var axTrusted = false
    @Published var axOK = false
    @Published var inputOK = false
    @Published var inputListenAccess = false
    @Published var conflictMessage: String? = nil
    @Published var syncingSources = false
    @Published var generatingReport = false
    @Published var lastSyncSummary: String? = nil
    @Published var stats = DashboardSnapshot()

    let paths: Paths
    let cfg: Config
    let daemon: Daemon

    private var refreshTimer: Timer?
    private var permTimer: Timer?
    private let statsQueue = DispatchQueue(label: "dev.lifetrace.app.stats", qos: .utility)
    private var statsInFlight = false
    private var lastStorageScan: Date = .distantPast
    private var cachedStorageBytes: Int64 = 0

    init() {
        paths = Paths()
        cfg = Config.load(paths.config)
        Zone.configure(ProcessInfo.processInfo.environment["LIFETRACE_UTC_OFFSET"], cfg.utcOffset)
        daemon = Daemon(paths: paths, cfg: cfg)
        daemon.onStateChange = { [weak self] in
            Task { @MainActor in self?.syncFromDaemon() }
        }
    }

    func startDaemon() {
        let ok = daemon.startInExistingRunLoop(handleExitSignals: false)
        running = ok
        if !ok {
            conflictMessage = "已有另一个 lifetrace 进程正在运行，请先停止旧进程后重试。"
        } else {
            conflictMessage = nil
        }
        syncFromDaemon()
        refreshStats()
    }

    func shutdownDaemon() {
        stopDashboardRefresh()
        stopPermissionPolling()
        if running {
            daemon.shutdown(reason: "signal")
            running = false
        }
    }

    func syncFromDaemon() {
        paused = daemon.paused
        idleAway = daemon.idleAway
        axTrusted = daemon.axTrusted
        axOK = daemon.axOK
        inputOK = daemon.inputOK
        inputListenAccess = CGPreflightListenEventAccess()
    }

    func togglePause() {
        guard running else { return }
        daemon.setPaused(!paused)
        syncFromDaemon()
    }

    func startDashboardRefresh() {
        refreshStats(forceStorage: true)
        refreshTimer?.invalidate()
        refreshTimer = Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.daemon.recheckPermission()
                self?.syncFromDaemon()
                self?.refreshStats()
            }
        }
    }

    func stopDashboardRefresh() {
        refreshTimer?.invalidate()
        refreshTimer = nil
    }

    func startPermissionPolling() {
        checkPermissionsNow()
        permTimer?.invalidate()
        permTimer = Timer.scheduledTimer(withTimeInterval: 0.6, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.checkPermissionsNow() }
        }
    }

    func stopPermissionPolling() {
        permTimer?.invalidate()
        permTimer = nil
    }

    func checkPermissionsNow() {
        if running {
            daemon.recheckPermission()
            syncFromDaemon()
        } else {
            axTrusted = AXIsProcessTrusted()
            axOK = axTrusted && cfg.ax
            inputListenAccess = CGPreflightListenEventAccess()
            inputOK = inputListenAccess
        }
    }

    func requestAccessibilityPermission() {
        let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(opts)
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    func requestInputMonitoringPermission() {
        _ = CGRequestListenEventAccess()
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent") {
            NSWorkspace.shared.open(url)
        }
    }

    func openDataFolder() {
        paths.ensure()
        NSWorkspace.shared.open(URL(fileURLWithPath: paths.home, isDirectory: true))
    }

    func openConfigFile() {
        let dir = (paths.config as NSString).deletingLastPathComponent
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        if FileManager.default.fileExists(atPath: paths.config) {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: paths.config)])
        } else {
            NSWorkspace.shared.open(URL(fileURLWithPath: dir, isDirectory: true))
        }
    }

    func syncSourcesNow() {
        guard !syncingSources else { return }
        syncingSources = true
        lastSyncSummary = nil
        let repoDir = (NSHomeDirectory() as NSString).appendingPathComponent(".local/lib/lifetrace")
        statsQueue.async { [weak self] in
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            p.arguments = ["python3", "-m", "lifetrace_sources", "run"]
            p.currentDirectoryURL = URL(fileURLWithPath: repoDir)
            var env = ProcessInfo.processInfo.environment
            let extraPath = "\(NSHomeDirectory())/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
            env["PATH"] = extraPath + ":" + (env["PATH"] ?? "")
            p.environment = env
            let out = Pipe()
            p.standardOutput = out
            p.standardError = FileHandle.nullDevice
            var msg = "同步完成"
            do {
                try p.run()
                p.waitUntilExit()
                let data = out.fileHandleForReading.readDataToEndOfFile()
                if p.terminationStatus == 0, let text = String(data: data, encoding: .utf8), let j = J.parse(text),
                   case .a(let arr)? = j["sources"] {
                    let added = arr.reduce(0) { $0 + Int($1["count"]?.int ?? 0) }
                    msg = added > 0 ? "新增 \(added) 条多源记录" : "已是最新"
                } else {
                    msg = "多源同步返回异常 (\(p.terminationStatus))"
                }
            } catch {
                msg = "未找到多源读取器"
            }
            Task { @MainActor [weak self] in
                self?.syncingSources = false
                self?.lastSyncSummary = msg
                self?.refreshStats()
            }
        }
    }

    func relaunchSelf() {
        let bundleURL = Bundle.main.bundleURL
        guard bundleURL.pathExtension == "app" else { return }
        shutdownDaemon()
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/sh")
        task.arguments = ["-c", "sleep 0.5 && open -n \"$1\"", "--", bundleURL.path]
        try? task.run()
        NSApp.terminate(nil)
    }

    func openHtmlReport() {
        guard !generatingReport else { return }
        generatingReport = true
        lastSyncSummary = "正在生成活动详览…"
        let repoDir = (NSHomeDirectory() as NSString).appendingPathComponent(".local/lib/lifetrace")
        let wrapper = (NSHomeDirectory() as NSString).appendingPathComponent(".local/bin/lifetrace-report")
        statsQueue.async { [weak self] in
            let p = Process()
            if FileManager.default.isExecutableFile(atPath: wrapper) {
                p.executableURL = URL(fileURLWithPath: wrapper)
                p.arguments = ["--days", "7", "--open"]
            } else {
                p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                p.arguments = ["python3", "-m", "lifetrace_report", "--days", "7", "--open"]
                p.currentDirectoryURL = URL(fileURLWithPath: repoDir)
            }
            var env = ProcessInfo.processInfo.environment
            let extraPath = "\(NSHomeDirectory())/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
            env["PATH"] = extraPath + ":" + (env["PATH"] ?? "")
            p.environment = env
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            var msg = "已在浏览器打开活动详览"
            do {
                try p.run()
                p.waitUntilExit()
                if p.terminationStatus != 0 {
                    msg = "生成详览失败 (\(p.terminationStatus))"
                }
            } catch {
                msg = "未找到报告生成器"
            }
            Task { @MainActor [weak self] in
                self?.generatingReport = false
                self?.lastSyncSummary = msg
            }
        }
    }

    func refreshStats(forceStorage: Bool = false) {
        guard !statsInFlight else { return }
        statsInFlight = true
        let p = paths
        let glance = cfg.glanceS
        let isRunning = running
        let myPid = getpid()
        let nowDate = Date()
        let needStorage = forceStorage || cachedStorageBytes == 0 || nowDate.timeIntervalSince(lastStorageScan) >= 30.0
        let prevStorage = cachedStorageBytes
        statsQueue.async { [weak self] in
            let today = Zone.today()
            var snap = DashboardSnapshot()
            let storage = needStorage ? p.storageBytes() : prevStorage
            snap.storageBytes = storage
            if let ps = ProcStats.of(myPid) {
                snap.memoryMB = ps.footprintMB
                snap.cpuAvgPct = ps.avgCPUPercent
            }
            if let idx = try? Index(p) {
                _ = idx.catchUp()
                let ov = idx.overview(today: today)
                snap.recordedDays = ov.recordedDays
                snap.firstDay = ov.firstDay
                snap.totalRecords = ov.totalRecords
                snap.totalEvents = ov.totalEvents
                snap.totalSources = ov.totalSources
                snap.todayRecords = ov.todayRecords
                snap.todayEvents = ov.todayEvents
                snap.todaySources = ov.todaySources
                if let from = Zone.dayStart(today) {
                    let to = from + Zone.dayMs
                    var segs = idx.segments(from: from, to: to)
                    if isRunning {
                        let live = Log.replayLastRun(p, glanceS: glance).0.peekOpen(at: Zone.nowMs()).map { Seg($0) }
                        segs += live.filter { $0.startMs >= from && $0.startMs < to }
                    }
                    let st = Query.stats(days: [today], segs: segs, top: 5)
                    snap.todayActiveSeconds = st["totals"]?["active_s"]?.dbl ?? 0
                    snap.todaySwitches = Int(st["app_switches"]?.int ?? 0)
                    snap.todayDeepFocusBlocks = Int(st["deep_focus_blocks"]?.int ?? 0)
                }
            }
            snap.lastUpdated = Date()
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.statsInFlight = false
                if needStorage {
                    self.cachedStorageBytes = storage
                    self.lastStorageScan = nowDate
                }
                self.stats = snap
            }
        }
    }

    var statusLabel: String {
        if conflictMessage != nil { return "检测到重复实例" }
        if !running { return "未启动" }
        if paused { return "已暂停" }
        if idleAway { return "长空闲待机" }
        return axOK ? "静默采集中" : "仅应用级采集"
    }

    var statusColor: Color {
        if conflictMessage != nil || !running { return .red }
        if paused { return .orange }
        return axOK ? Color(red: 0.16, green: 0.72, blue: 0.45) : .orange
    }

    var needsPermissions: Bool {
        !axTrusted || (cfg.inputCounts && !inputListenAccess)
    }

    var menuBarSymbol: String {
        if !running || conflictMessage != nil { return "waveform.path.ecg.rectangle" }
        if paused { return "pause.circle" }
        return axOK ? "waveform.path.ecg" : "exclamationmark.circle"
    }
}

enum Formatters {
    static func count(_ n: Int64) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        return f.string(from: NSNumber(value: n)) ?? "\(n)"
    }

    static func bytes(_ b: Int64) -> String {
        let bf = ByteCountFormatter()
        bf.allowedUnits = [.useKB, .useMB, .useGB]
        bf.countStyle = .file
        return bf.string(fromByteCount: b)
    }

    static func duration(_ seconds: Double) -> String {
        let totalMinutes = Int(seconds / 60)
        if totalMinutes >= 60 {
            return "\(totalMinutes / 60)h \(totalMinutes % 60)m"
        }
        if totalMinutes > 0 {
            return "\(totalMinutes)m"
        }
        return "\(Int(seconds))s"
    }
}
