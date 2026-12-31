import SwiftUI

struct DashboardView: View {
    @ObservedObject var state: AppState
    let onOpenOnboarding: () -> Void
    let onQuit: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            header
            if let msg = state.conflictMessage {
                conflictBanner(msg)
            }
            metricsGrid
            todayRhythmBar
            permissionStrip
            Divider().opacity(0.6)
            footerActions
        }
        .padding(16)
        .frame(width: 332)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Circle()
                .fill(state.statusColor)
                .frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 1) {
                Text("Lifetrace")
                    .font(.system(size: 14, weight: .semibold))
                Text(state.statusLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }
            Spacer()
            if state.running {
                Button(action: { state.togglePause() }) {
                    Label(state.paused ? "恢复" : "暂停", systemImage: state.paused ? "play.fill" : "pause.fill")
                        .font(.system(size: 11, weight: .medium))
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
    }

    private func conflictBanner(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(.orange)
                .font(.system(size: 12))
                .padding(.top, 1)
            Text(text)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
    }

    private var metricsGrid: some View {
        let s = state.stats
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            MetricCard(
                title: "已运行天数",
                value: "\(s.recordedDays)",
                unit: "天",
                footnote: s.firstDay.map { "始于 \($0)" } ?? "等待首条记录"
            )
            MetricCard(
                title: "今日捕捉",
                value: Formatters.count(s.todayRecords),
                unit: "条",
                footnote: "事件 \(Formatters.count(s.todayEvents)) · 多源 \(Formatters.count(s.todaySources))"
            )
            MetricCard(
                title: "累计捕捉",
                value: Formatters.count(s.totalRecords),
                unit: "条",
                footnote: "事件 \(Formatters.count(s.totalEvents)) · 多源 \(Formatters.count(s.totalSources))"
            )
            MetricCard(
                title: "本机占用",
                value: Formatters.bytes(s.storageBytes),
                unit: nil,
                footnote: s.memoryMB > 0 ? String(format: "内存 %.1f MB", s.memoryMB) : "100% 本地存储"
            )
        }
    }

    private var todayRhythmBar: some View {
        let s = state.stats
        return HStack(spacing: 0) {
            rhythmCell(label: "今日活跃", value: Formatters.duration(s.todayActiveSeconds))
            Divider().frame(height: 22).opacity(0.5)
            rhythmCell(label: "应用切换", value: "\(s.todaySwitches) 次")
            Divider().frame(height: 22).opacity(0.5)
            rhythmCell(label: "深度专注", value: "\(s.todayDeepFocusBlocks) 块")
        }
        .padding(.vertical, 8)
        .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 8))
    }

    private func rhythmCell(label: String, value: String) -> some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.system(size: 12, weight: .semibold).monospacedDigit())
            Text(label)
                .font(.system(size: 10))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private var permissionStrip: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                PermissionPill(label: "窗口级", granted: state.axOK, action: onOpenOnboarding)
                PermissionPill(label: "输入计数", granted: state.inputOK, action: onOpenOnboarding)
                Spacer()
                Label("永不录屏", systemImage: "lock.shield")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
            }
            if let syncMsg = state.lastSyncSummary {
                Text(syncMsg)
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var footerActions: some View {
        HStack(spacing: 12) {
            Button(action: onOpenOnboarding) {
                Text(state.needsPermissions ? "开启权限…" : "权限引导")
            }
            .buttonStyle(.plain)
            .font(.system(size: 11, weight: state.needsPermissions ? .semibold : .regular))
            .foregroundStyle(state.needsPermissions ? Color.orange : Color.secondary)

            Button(action: { state.openHtmlReport() }) {
                Text(state.generatingReport ? "生成中…" : "活动详览")
            }
            .buttonStyle(.plain)
            .disabled(state.generatingReport)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(Color.accentColor)

            Button(action: { state.syncSourcesNow() }) {
                Text(state.syncingSources ? "同步中…" : "同步多源")
            }
            .buttonStyle(.plain)
            .disabled(state.syncingSources)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)

            Button(action: { state.openDataFolder() }) {
                Text("数据目录")
            }
            .buttonStyle(.plain)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)

            Spacer()

            Button(action: onQuit) {
                Text("退出")
            }
            .buttonStyle(.plain)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)
        }
    }
}

private struct MetricCard: View {
    let title: String
    let value: String
    let unit: String?
    let footnote: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value)
                    .font(.system(size: 20, weight: .semibold).monospacedDigit())
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                if let unit {
                    Text(unit)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                }
            }
            Text(footnote)
                .font(.system(size: 10).monospacedDigit())
                .foregroundStyle(.tertiary)
                .lineLimit(1)
                .truncationMode(.tail)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 9))
    }
}

private struct PermissionPill: View {
    let label: String
    let granted: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: granted ? "checkmark.circle.fill" : "circle.dashed")
                    .font(.system(size: 10))
                    .foregroundStyle(granted ? Color(red: 0.16, green: 0.72, blue: 0.45) : .orange)
                Text(label)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(granted ? Color.primary : Color.orange)
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background((granted ? Color.primary.opacity(0.05) : Color.orange.opacity(0.12)), in: Capsule())
        }
        .buttonStyle(.plain)
        .focusable(false)
    }
}
