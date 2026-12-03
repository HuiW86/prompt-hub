import AppKit

@discardableResult func chord() -> UInt64 {
  let mods: [(CGKeyCode, CGEventFlags)] = [
    (59, .maskControl), (58, .maskAlternate), (56, .maskShift),
  ]
  var flags = CGEventFlags()
  let source = CGEventSource(stateID: .hidSystemState)
  func post(_ code: CGKeyCode, _ down: Bool, _ modifier: Bool = false) {
    let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
    if modifier { event.type = .flagsChanged }
    event.flags = flags
    event.post(tap: .cghidEventTap)
    usleep(18000)
  }
  for (code, flag) in mods {
    flags.insert(flag)
    post(code, true, true)
  }
  let start = mach_absolute_time()
  post(38, true)
  post(38, false)
  for (code, flag) in mods.reversed() {
    flags.remove(flag)
    post(code, false, true)
  }
  return start
}
