import AppKit

// Keep the prior pasteboard in memory while the isolated test exercises real copying.
// Restore only if the child wrote a known test value and no subsequent copy intervened.
let pb = NSPasteboard.general
let initial = pb.changeCount
let saved = (pb.pasteboardItems ?? []).map { item in
  item.types.compactMap { type in item.data(forType: type).map { (type, $0) } }
}
let child = Process()
child.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
child.arguments = Array(CommandLine.arguments.dropFirst())
try child.run()
child.waitUntilExit()
let written = pb.changeCount
if written != initial, let value = pb.string(forType: .string) {
  let expected = Set((0..<6).map { "测试正文 \($0)" })
  if expected.contains(value) && pb.changeCount == written {
    let items = saved.map { formats in
      let item = NSPasteboardItem()
      for (type, data) in formats { item.setData(data, forType: type) }
      return item
    }
    pb.clearContents()
    pb.writeObjects(items)
    print("Restored pasteboard after verified test copy.")
  }
}
exit(child.terminationStatus)
