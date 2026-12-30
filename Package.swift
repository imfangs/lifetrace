// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "lifetrace",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "lifetrace", targets: ["lifetrace"]),
        .executable(name: "LifetraceApp", targets: ["LifetraceApp"]),
    ],
    targets: [
        .target(name: "LifetraceCore", linkerSettings: [.linkedLibrary("sqlite3")]),
        .target(name: "LifetraceDaemon", dependencies: ["LifetraceCore"]),
        .executableTarget(name: "lifetrace", dependencies: ["LifetraceCore", "LifetraceDaemon"]),
        .executableTarget(name: "LifetraceApp", dependencies: ["LifetraceCore", "LifetraceDaemon"]),
        .testTarget(name: "LifetraceCoreTests", dependencies: ["LifetraceCore"]),
    ]
)
