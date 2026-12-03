// Sample the composed display, restricted to the test window. No frames are saved.
// Start with the HUD visible. The isolated app must own Ctrl+Option+Shift+J.
import AppKit
import CoreMedia
import ScreenCaptureKit

struct Failure: Error, CustomStringConvertible {
  let description: String
  init(_ message: String) { description = message }
}
func visible(_ id: CGWindowID) -> Bool {
  let info =
    CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
  return info.contains { ($0[kCGWindowNumber as String] as? UInt32) == id }
}
final class Frames: NSObject, SCStreamOutput, @unchecked Sendable {
  let lock = NSLock()
  var edges = [(Int, Int8)]()
  var frames = [(UInt64, Double)]()
  func stream(
    _ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType
  ) {
    guard
      let meta =
        (CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]])?.first,
      let stamp = meta[.displayTime] as? UInt64, let img = buffer.imageBuffer
    else { return }
    CVPixelBufferLockBaseAddress(img, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(img, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(img) else { return }
    let ptr = base.assumingMemoryBound(to: UInt8.self)
    let stride = CVPixelBufferGetBytesPerRow(img)
    let w = CVPixelBufferGetWidth(img)
    let h = CVPixelBufferGetHeight(img)
    func difference(_ index: Int) -> Int { Int(ptr[index + 4 + 1]) - Int(ptr[index + 1]) }
    lock.lock()
    defer { lock.unlock() }
    // Interior of the result list. Window borders, sidebar, header and shadow are excluded.
    if edges.isEmpty {
      var found = [(Int, Int8)]()
      for y in (h / 4)..<(h * 4 / 5) {
        for x in 10..<(w - 10) {
          let offset = y * stride + x * 4
          let delta = difference(offset)
          if abs(delta) > 38 { found.append((offset, delta > 0 ? 1 : -1)) }
        }
      }
      guard found.count >= 90 else { return }
      edges = found
    }
    let matched = edges.reduce(0) { sum, edge in
      sum + (difference(edge.0) * Int(edge.1) > 23 ? 1 : 0)
    }
    frames.append((stamp, Double(matched) / Double(edges.count)))
  }
  func first(after: UInt64, visible: Bool) -> UInt64? {
    lock.lock()
    defer { lock.unlock() }
    return frames.first { $0.0 >= after && (visible ? $0.1 >= 0.75 : $0.1 <= 0.10) }?.0
  }
}
@main struct Run {
  static func wait(_ condition: () -> Bool) async throws {
    for _ in 0..<300 {
      if condition() { return }
      try await Task.sleep(nanoseconds: 10_000_000)
    }
    throw Failure("Window or compositor frame did not reach the expected state")
  }
  static func main() async throws {
    guard CommandLine.arguments.count == 2, let pid = Int32(CommandLine.arguments[1]) else {
      throw Failure("Supply the isolated app PID")
    }
    let share = try await SCShareableContent.excludingDesktopWindows(
      true, onScreenWindowsOnly: true)
    guard
      let win = share.windows.first(where: {
        $0.owningApplication?.processID == pid && abs($0.frame.width - 720) < 1
      }),
      let display = share.displays.first(where: {
        $0.frame.contains(CGPoint(x: win.frame.midX, y: win.frame.midY))
      })
    else { throw Failure("Show the test HUD before measuring") }
    let filter = SCContentFilter(display: display, including: [win])
    let cfg = SCStreamConfiguration()
    cfg.width = 360
    cfg.height = 220
    cfg.showsCursor = false
    cfg.queueDepth = 5
    cfg.minimumFrameInterval = CMTime(value: 1, timescale: 120)
    cfg.sourceRect = win.frame.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
    cfg.pixelFormat = kCVPixelFormatType_32BGRA
    let stream = SCStream(filter: filter, configuration: cfg, delegate: nil)
    let frames = Frames()
    try stream.addStreamOutput(
      frames, type: .screen, sampleHandlerQueue: DispatchQueue(label: "org.frame.samples"))
    try await stream.startCapture()
    try await wait { frames.first(after: 0, visible: true) != nil }
    var timebase = mach_timebase_info_data_t()
    mach_timebase_info(&timebase)
    var results = [Double]()
    for i in 0..<35 {
      let hide = chord()
      try await wait { !visible(win.windowID) && frames.first(after: hide, visible: false) != nil }
      try await Task.sleep(nanoseconds: 120_000_000)
      let start = chord()
      try await wait { frames.first(after: start, visible: true) != nil }
      guard let stamp = frames.first(after: start, visible: true), visible(win.windowID) else {
        throw Failure("HUD not visible")
      }
      let ms = Double(stamp - start) * Double(timebase.numer) / Double(timebase.denom) / 1e6
      if i >= 5 { results.append(ms) }
      try await Task.sleep(nanoseconds: 120_000_000)
    }
    try await stream.stopCapture()
    let sorted = results.sorted()
    let p95 = sorted[Int(ceil(0.95 * Double(sorted.count))) - 1]
    print(
      String(
        decoding: try JSONSerialization.data(withJSONObject: [
          "warmup": 5, "samples_ms": results, "p95_ms": p95,
        ]), as: UTF8.self))
    if p95 > 200 { exit(1) }
  }
}
