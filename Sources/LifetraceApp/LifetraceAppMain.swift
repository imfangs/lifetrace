import AppKit
import SwiftUI

@MainActor
final class AppController: NSObject, NSApplicationDelegate, NSPopoverDelegate, NSWindowDelegate {
    let state = AppState()
    private var statusItem: NSStatusItem?
    private let popover = NSPopover()
    private var onboardingWindow: NSWindow?
    private var previewWindow: NSWindow?
    private var eventMonitor: Any?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        let args = CommandLine.arguments
        let isPreviewOnboarding = args.contains("--preview-onboarding")
        let isPreviewDashboard = args.contains("--preview-dashboard")

        if !isPreviewOnboarding && !isPreviewDashboard {
            state.startDaemon()
        } else {
            state.checkPermissionsNow()
            state.refreshStats()
        }

        setupStatusBar()

        if isPreviewOnboarding {
            showOnboardingWindow()
        } else if isPreviewDashboard {
            showPreviewDashboardWindow()
        } else if state.needsPermissions && !UserDefaults.standard.bool(forKey: "lifetrace.onboarding.dismissed") {
            showOnboardingWindow()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        state.shutdownDaemon()
    }

    private func setupStatusBar() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            updateStatusIcon(button)
            button.action = #selector(togglePopover(_:))
            button.target = self
        }
        statusItem = item

        popover.behavior = .transient
        popover.delegate = self
        popover.contentViewController = NSHostingController(
            rootView: DashboardView(
                state: state,
                onOpenOnboarding: { [weak self] in
                    self?.popover.performClose(nil)
                    self?.showOnboardingWindow()
                },
                onQuit: { NSApp.terminate(nil) }
            )
        )

        let prevHandler = state.daemon.onStateChange
        state.daemon.onStateChange = { [weak self] in
            prevHandler?()
            Task { @MainActor [weak self] in
                guard let self, let btn = self.statusItem?.button else { return }
                self.updateStatusIcon(btn)
            }
        }
    }

    private func updateStatusIcon(_ button: NSStatusBarButton) {
        let img = NSImage(systemSymbolName: state.menuBarSymbol, accessibilityDescription: "Lifetrace")
        img?.isTemplate = true
        button.image = img
        button.toolTip = "Lifetrace · \(state.statusLabel)"
    }

    @objc private func togglePopover(_ sender: Any?) {
        guard let button = statusItem?.button else { return }
        if popover.isShown {
            popover.performClose(sender)
        } else {
            state.checkPermissionsNow()
            updateStatusIcon(button)
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            NSApp.activate(ignoringOtherApps: true)
        }
    }

    func showOnboardingWindow() {
        if let win = onboardingWindow {
            win.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            return
        }
        let host = NSHostingController(rootView: OnboardingView(state: state) { [weak self] in
            UserDefaults.standard.set(true, forKey: "lifetrace.onboarding.dismissed")
            self?.onboardingWindow?.close()
            self?.onboardingWindow = nil
        })
        let win = NSWindow(contentViewController: host)
        win.title = "Lifetrace 权限设置"
        win.styleMask = [.titled, .closable]
        win.isReleasedWhenClosed = false
        win.center()
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        onboardingWindow = win
    }

    func popoverWillShow(_ notification: Notification) {
        state.startDashboardRefresh()
    }

    func popoverDidClose(_ notification: Notification) {
        state.stopDashboardRefresh()
    }

    func windowWillClose(_ notification: Notification) {
        if let win = notification.object as? NSWindow, win == previewWindow {
            state.stopDashboardRefresh()
        }
    }

    private func showPreviewDashboardWindow() {
        let host = NSHostingController(
            rootView: DashboardView(
                state: state,
                onOpenOnboarding: { [weak self] in self?.showOnboardingWindow() },
                onQuit: { NSApp.terminate(nil) }
            )
        )
        let win = NSWindow(contentViewController: host)
        win.title = "Lifetrace"
        win.styleMask = [.titled, .closable]
        win.isReleasedWhenClosed = false
        win.delegate = self
        win.center()
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        previewWindow = win
        state.startDashboardRefresh()
    }
}

@main
struct LifetraceAppMain {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppController()
        app.delegate = delegate
        app.run()
    }
}
