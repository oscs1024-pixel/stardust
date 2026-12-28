"""Run with Python Playwright against an isolated loopback workbench after onboarding.

STARDUST_TEST_URL must point to a disposable, authenticated workbench with assistant
mode enabled. Supply a Playwright storage state via STARDUST_TEST_STATE if needed.
"""
from pathlib import Path
import os
import re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright


def check_header(overlay, name):
    issues = overlay.evaluate("""page => {
      const issues = [];
      const header = page.querySelector('[data-workdesk-page-header]');
      const row = header.firstElementChild;
      const title = row.querySelector('h1');
      const chat = document.querySelector('[data-liquid-chat-header]');
      const layout = document.querySelector('[data-panel-layout-controls]');
      const rect = el => el.getBoundingClientRect();
      const hit = el => {
        const {left, top, width, height} = rect(el);
        return el.contains(document.elementFromPoint(left + width/2, top + height/2));
      };
      if (rect(header).top !== 0 || rect(row).top !== 0 ||
          !header.contains(document.elementFromPoint(rect(row).left + 1, 1)))
        issues.push('gap above page header');
      if (header.querySelectorAll('h1').length !== 1 || !hit(title) ||
          title.scrollWidth > title.clientWidth + 1) issues.push('missing or clipped title');
      if (!chat || chat.checkVisibility({visibilityProperty:true}) || hit(chat) ||
          [...chat.querySelectorAll('button')].some(hit)) issues.push('conversation header exposed');
      if (getComputedStyle(row).webkitAppRegion !== 'drag') issues.push('missing drag area');
      if (rect(layout).right > innerWidth - 138) issues.push('caption collision');
      const quota = document.querySelector('[data-workdesk-quota-slot] > *');
      const edge = Math.min(rect(layout).left, quota ? rect(quota).left : Infinity);
      for (const el of page.querySelectorAll('[data-workdesk-page-header] button, [data-workdesk-skills-tablist]')) {
        if (!hit(el) || rect(el).right > edge || rect(el).left < rect(title).right ||
            getComputedStyle(el).webkitAppRegion !== 'no-drag') issues.push(el.outerHTML.slice(0,80));
      }
      return issues;
    }""")
    assert not issues, (name, issues)


def check_quota(page, overlay, name, popover):
    # A disposable offline account has no live quota. Exercise its real slot.
    slot = page.locator('[data-workdesk-quota-slot="floating"]:empty')
    if not slot.count():
        return
    slot.evaluate("""el => {
      const button = document.createElement('button');
      button.id = 'test-quota';
      button.textContent = 'Quota';
      button.style.cssText = 'width:165px;height:32px';
      button.onclick = () => button.dataset.clicked = 'true';
      el.append(button);
    }""")
    button = page.locator('#test-quota')
    try:
        check_header(overlay, name + '-quota')
        # An outside click dismisses the popover. Check the hit target now
        # and click it after exercising the two tabs and closing the card.
        if popover:
            button.click(trial=True)
            return
        button.click()
        assert button.get_attribute('data-clicked') == 'true'
    finally:
        button.evaluate("el => el.remove()")


def check(page, output, prefix="wco", css=None, windows=True):
    page.set_default_timeout(2500)
    for language in ("zh", "en"):
        page.evaluate("""language => {
          const key = 't3code:client-settings:v1';
          localStorage[key] = JSON.stringify({...JSON.parse(localStorage[key]), language});
        }""", language)
        page.reload()
        page.locator("[data-workdesk-chief]").first.click()
        page.wait_for_timeout(400)
        if windows:
            page.evaluate("""() => {
              const root = document.documentElement;
              root.classList.add('electron-windows', 'wco');
              root.dataset.platform = 'windows';
              root.style.setProperty('--wco-caption-right','138px');
              root.style.setProperty('--wco-caption-height','32px');
              const caption = document.createElement('div');
              caption.id = 'test-caption';
              caption.style.cssText = 'position:fixed;top:0;right:0;width:138px;height:32px;z-index:99999;display:flex;justify-content:space-around;align-items:center';
              caption.textContent = '─　　 □　　 ×';
              document.body.append(caption);
              window.dispatchEvent(new Event('resize'));
            }""")
        if css:
            page.add_style_tag(content=css)
        team = page.locator('[data-workdesk-tool="team"]')
        assert team.get_attribute("aria-label") == ("团队" if language == "zh" else "Team")
        layout = page.locator("[data-panel-layout-controls] button").first
        card = page.locator("[data-thread-details-card]:visible").first
        panel = page.locator("[data-thread-details-panel]:visible").first
        for width in (1600, 1280, 1100, 960):
            page.set_viewport_size({"width": width, "height": 900})
            page.wait_for_timeout(250)
            for kind in ("team", "skills", "automations", "overview"):
                if kind == "overview":
                    page.locator('[data-workdesk-bottom="more"]').click()
                    page.get_by_text(re.compile("^(今日简报|Daily briefing)$")).first.click()
                else:
                    page.locator(f'[data-workdesk-tool="{kind}"]').first.click()
                overlay = page.locator(f'[data-workdesk-page="{kind}"]')
                overlay.wait_for()
                if not card.is_visible():
                    layout.click()
                card.wait_for()
                mode = panel.get_attribute("data-thread-details-panel")
                for state in ("open", "closed"):
                    page.mouse.move(1, 800)
                    if windows:
                        page.evaluate("document.activeElement.blur()")
                    page.wait_for_timeout(180)
                    name = f"{prefix}-{language}-{width}-{kind}-{state}"
                    page.screenshot(path=output / f"{name}.png", animations="disabled")
                    rect = overlay.bounding_box()
                    if windows:
                        assert rect["y"] == 0, (name, rect)
                        check_header(overlay, name)
                        check_quota(page, overlay, name, state == "open" and mode != "inline")
                    if state == "open":
                        if mode == "inline":
                            assert rect["x"] + rect["width"] <= card.bounding_box()["x"] + 1, name
                        # Artifacts is a tab on the details card, not a command overlay.
                        tabs = card.locator('button[aria-pressed]')
                        for index in (1, 0):
                            tabs.nth(index).click()
                            assert tabs.nth(index).get_attribute("aria-pressed") == "true"
                        if windows and kind == "team":
                            assert re.search("产物|Artifact", tabs.first.inner_text())
                            page.mouse.move(1, 800)
                            page.screenshot(path=output / f"{prefix}-{language}-{width}-artifacts-open.png")
                        if mode == "inline":
                            layout.click()
                        else:
                            page.keyboard.press("Escape")
                        card.wait_for(state="hidden")
                if windows and kind == "team":
                    page.screenshot(path=output / f"{prefix}-{language}-{width}-artifacts-closed.png")
                    overlay.locator("[data-workdesk-create-bot]").click()
                    dialog = page.get_by_role("dialog").last
                    dialog.wait_for()
                    page.keyboard.press("Escape")
                    dialog.wait_for(state="hidden")
                overlay.locator("[data-workdesk-page-back]").click()
                overlay.wait_for(state="hidden")
                print(language, width, kind, mode, "open/closed passed", flush=True)


if __name__ == "__main__":
    url = os.environ["STARDUST_TEST_URL"]
    target = urlsplit(url)
    assert target.hostname == "127.0.0.1" and target.port and target.port != 8765
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(storage_state=os.getenv("STARDUST_TEST_STATE"), reduced_motion="reduce")
        context.route("**/*", lambda r: r.continue_() if urlsplit(r.request.url).netloc == target.netloc else r.abort())
        page = context.new_page()
        page.goto(url)
        check(page, Path.cwd())
        browser.close()
