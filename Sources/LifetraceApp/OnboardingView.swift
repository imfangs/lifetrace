import SwiftUI

struct OnboardingView: View {
    @ObservedObject var state: AppState
    let onFinish: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            header
            VStack(spacing: 10) {
                PermissionStepCard(
                    step: "1",
                    title: "辅助功能",
                    badge: "必选",
                    detail: "读取前台窗口标题、文档路径与脱敏可见文本，让 AI 知道你在处理什么事。自动跳过密码框、无痕窗口与敏感银行应用。",
                    granted: state.axTrusted,
                    actionLabel: "申请并去开启",
                    action: { state.requestAccessibilityPermission() }
                )
                PermissionStepCard(
                    step: "2",
                    title: "输入监控",
                    badge: "可选",
                    detail: "仅统计每分钟敲键、点击与滚动次数（绝不记录按了什么键），用于区分写作、阅读与被打断的专注节奏。",
                    granted: state.inputListenAccess,
                    actionLabel: "申请并去开启",
                    action: { state.requestInputMonitoringPermission() }
                )
            }

            if state.inputListenAccess && !state.inputOK {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.clockwise.circle")
                        .foregroundStyle(.secondary)
                    Text("系统已授权输入监控，平滑重启一次即可立即接通键盘计数。")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("立即重启") { state.relaunchSelf() }
                        .controlSize(.small)
                }
                .padding(10)
                .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 8))
            }

            HStack {
                Label("永不录屏 · 零网络外发 · 数据仅存于本机", systemImage: "lock.shield")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                Spacer()
                if allReady {
                    Button(action: onFinish) {
                        Text("收进菜单栏运行")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .keyboardShortcut(.defaultAction)
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.16, green: 0.68, blue: 0.43))
                } else {
                    Button(action: onFinish) {
                        Text("先这样，稍后再开")
                            .font(.system(size: 12))
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .padding(22)
        .frame(width: 452)
        .onAppear { state.startPermissionPolling() }
        .onDisappear { state.stopPermissionPolling() }
    }

    private var allReady: Bool {
        state.axTrusted && (!state.cfg.inputCounts || state.inputListenAccess)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                Image(systemName: "waveform.path.ecg")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(Color(red: 0.16, green: 0.72, blue: 0.45))
                Text("欢迎使用 Lifetrace")
                    .font(.system(size: 17, weight: .semibold))
            }
            Text("点下面按钮会自动把 Lifetrace 注册进系统设置列表，直接拨动开关即可——开启后状态会自动变绿。")
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct PermissionStepCard: View {
    let step: String
    let title: String
    let badge: String
    let detail: String
    let granted: Bool
    let actionLabel: String
    let action: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                Circle()
                    .fill(granted ? Color(red: 0.16, green: 0.72, blue: 0.45).opacity(0.16) : Color.primary.opacity(0.07))
                    .frame(width: 26, height: 26)
                if granted {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Color(red: 0.16, green: 0.72, blue: 0.45))
                } else {
                    Text(step)
                        .font(.system(size: 12, weight: .semibold).monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.top, 1)

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(title)
                        .font(.system(size: 13, weight: .semibold))
                    Text(badge)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(Color.primary.opacity(0.06), in: Capsule())
                    Spacer()
                    if granted {
                        Text("已开启")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Color(red: 0.16, green: 0.72, blue: 0.45))
                    } else {
                        Button(actionLabel, action: action)
                            .controlSize(.small)
                    }
                }
                Text(detail)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(granted ? Color(red: 0.16, green: 0.72, blue: 0.45).opacity(0.35) : Color.primary.opacity(0.08), lineWidth: 1)
        )
    }
}
