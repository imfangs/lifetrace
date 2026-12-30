import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("usage: swift make_icon.swift <output_png_1024>\n", stderr)
    exit(2)
}

let outPath = CommandLine.arguments[1]
let size = 1024
let cs = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                          space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
    exit(1)
}

let w = CGFloat(size), h = CGFloat(size)
let pad = w * 0.08
let rect = CGRect(x: pad, y: pad, width: w - pad * 2, height: h - pad * 2)
let radius = rect.width * 0.225
let rounded = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

// Deep slate-charcoal vertical gradient background
ctx.saveGState()
ctx.addPath(rounded)
ctx.clip()
let bgColors = [
    CGColor(red: 0.12, green: 0.15, blue: 0.19, alpha: 1.0),
    CGColor(red: 0.06, green: 0.08, blue: 0.11, alpha: 1.0),
] as CFArray
if let grad = CGGradient(colorsSpace: cs, colors: bgColors, locations: [0, 1]) {
    ctx.drawLinearGradient(grad, start: CGPoint(x: w / 2, y: h - pad), end: CGPoint(x: w / 2, y: pad), options: [])
}

// Subtle inner top highlight
ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.12))
ctx.setLineWidth(6)
ctx.addPath(rounded)
ctx.strokePath()

// Subtle time-axis reference line
ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.10))
ctx.setLineWidth(4)
ctx.move(to: CGPoint(x: pad + 70, y: h * 0.50))
ctx.addLine(to: CGPoint(x: w - pad - 70, y: h * 0.50))
ctx.strokePath()

// Crisp emerald pulse trace path
let trace = CGMutablePath()
let pts: [(CGFloat, CGFloat)] = [
    (0.18, 0.50), (0.31, 0.50), (0.37, 0.62), (0.44, 0.34),
    (0.52, 0.72), (0.60, 0.42), (0.66, 0.54), (0.72, 0.50), (0.82, 0.50),
]
trace.move(to: CGPoint(x: pts[0].0 * w, y: pts[0].1 * h))
for p in pts.dropFirst() {
    trace.addLine(to: CGPoint(x: p.0 * w, y: p.1 * h))
}

// Soft glow under the trace
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 36, color: CGColor(red: 0.16, green: 0.80, blue: 0.50, alpha: 0.55))
ctx.setStrokeColor(CGColor(red: 0.22, green: 0.84, blue: 0.55, alpha: 1.0))
ctx.setLineWidth(38)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.addPath(trace)
ctx.strokePath()
ctx.restoreGState()

// Bright core highlight
ctx.setStrokeColor(CGColor(red: 0.76, green: 0.98, blue: 0.87, alpha: 0.85))
ctx.setLineWidth(12)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.addPath(trace)
ctx.strokePath()

// Live terminal dot
let dotR: CGFloat = 24
let endPt = CGPoint(x: 0.82 * w, y: 0.50 * h)
ctx.setFillColor(CGColor(red: 0.42, green: 0.94, blue: 0.68, alpha: 1.0))
ctx.fillEllipse(in: CGRect(x: endPt.x - dotR, y: endPt.y - dotR, width: dotR * 2, height: dotR * 2))
ctx.restoreGState()

guard let cgImg = ctx.makeImage() else { exit(1) }
let rep = NSBitmapImageRep(cgImage: cgImg)
guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: outPath))
