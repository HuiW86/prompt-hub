"""Run with Playwright and Chromium against the disposable Vite spike."""
import os

from playwright.sync_api import sync_playwright


def verify_hud(page, url):
    page.goto(url)
    search = page.locator("input")
    search.wait_for()
    rows = page.get_by_role("option")
    assert rows.count() == 3
    search.fill("评审")
    assert rows.count() == 1
    search.press("ArrowDown")
    search.press("Enter")
    page.wait_for_function("navigator.clipboard.readText().then(t => t.includes('键盘流程'))")

    search.press("Meta+k")
    page.get_by_role("grid", name="可用动作").wait_for()
    page.keyboard.press("Escape")
    assert search.input_value() == "评审"
    search.press("Escape")
    assert search.input_value() == ""
    assert search.evaluate("el => el === document.activeElement")
    results = search.evaluate("""el => {
      el.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
      const focused = el.getAttribute('aria-activedescendant');
      const results = ['ArrowUp','ArrowDown','Enter','Escape'].map(key => {
        const event = new KeyboardEvent('keydown', {key, isComposing:true, bubbles:true, cancelable:true});
        el.dispatchEvent(event);
        return !event.defaultPrevented && el.getAttribute('aria-activedescendant') === focused;
      });
      el.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}));
      return results;
    }""")
    assert results == [True] * 4
    print("HUD: search, copy, actions, back and four synthetic composition keys passed.")


def verify_matrix(page, url):
    page.goto(url + "?library")
    page.get_by_role("rowheader", name="产品经理").focus()
    active_cell = """() => {
      const cell = document.activeElement.closest('td,th');
      return cell ? [cell.parentElement.rowIndex, cell.cellIndex] : null;
    }"""
    positions = [page.evaluate(active_cell)]
    for key in ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]:
        page.keyboard.press(key)
        positions.append(page.evaluate(active_cell))
    assert positions == [[1, 0], [1, 1], [2, 1], [2, 0], [1, 0]], positions
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    page.get_by_role("heading", name="架构师").wait_for()
    page.keyboard.press("Escape")
    page.wait_for_function("document.activeElement.closest('tr')?.rowIndex === 2")
    assert page.evaluate(active_cell) == [2, 0]
    print("Matrix: four directions, open role and restore originating cell passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        context = browser.new_context(permissions=["clipboard-read", "clipboard-write"])
        page = context.new_page()
        url = os.environ.get("SPIKE_URL", "http://127.0.0.1:1470/spike.html")
        verify_hud(page, url)
        verify_matrix(page, url)
        browser.close()
