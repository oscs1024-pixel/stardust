"""Run with Python Playwright against an isolated loopback workbench after onboarding.

STARDUST_TEST_URL must point to a disposable, authenticated workbench with assistant
mode enabled. Supply a Playwright storage state via STARDUST_TEST_STATE if needed.
"""
from pathlib import Path
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright


def check(page, output, prefix="wco", css=None):
    page.set_default_timeout(1800)
    for language in ("zh", "en"):
        page.evaluate("""language => {
          const key = 't3code:client-settings:v1';
          localStorage[key] = JSON.stringify({...JSON.parse(localStorage[key]), language});
        }""", language)
        page.reload()
        team = page.locator('[data-workdesk-tool="team"]')
        team.wait_for()
        page.locator("[data-workdesk-chief]").first.click()
        page.wait_for_timeout(300)
        page.evaluate("""() => {
          const root = document.documentElement;
          root.classList.add('electron-windows', 'wco');
          root.dataset.platform = 'windows';
          root.style.setProperty('--wco-caption-right','138px');
          root.style.setProperty('--wco-caption-height','32px');
          window.dispatchEvent(new Event('resize'));
        }""")
        if css:
            page.add_style_tag(content=css)
        assert team.get_attribute("aria-label") == ("团队" if language == "zh" else "Team"), team.get_attribute("aria-label")
        layout = page.locator("[data-panel-layout-controls] button").first
        card = page.locator("[data-thread-details-card]:visible").first
        panel = page.locator("[data-thread-details-panel]:visible").first
        overlay = page.locator('[data-workdesk-page="team"]')
        for width in (1600, 1280, 1100, 960):
            page.set_viewport_size({"width": width, "height": 900})
            page.wait_for_timeout(300)
            if not overlay.is_visible():
                team.click()
            overlay.wait_for()
            if not card.is_visible():
                layout.click()
            card.wait_for()
            page.wait_for_timeout(300)
            mode = panel.get_attribute("data-thread-details-panel")
            page.screenshot(path=output / f"{prefix}-{language}-{width}-open.png")
            if mode == "inline":
                rect = overlay.bounding_box()
                assert rect["x"] + rect["width"] <= card.bounding_box()["x"] + 1, (width, rect)
            tabs = card.locator('button[aria-pressed]')
            for index in (1, 0):
                tabs.nth(index).click()
                assert tabs.nth(index).get_attribute("aria-pressed") == "true"
            if mode == "inline":
                layout.click()
            else:
                page.keyboard.press("Escape")
            card.wait_for(state="hidden")
            assert overlay.is_visible()
            controls = page.locator("[data-panel-layout-controls]").bounding_box()
            assert controls["x"] + controls["width"] <= width - 138
            assert overlay.bounding_box()["y"] >= controls["y"] + controls["height"]
            page.screenshot(path=output / f"{prefix}-{language}-{width}-closed.png")
            print(language, width, mode, "open/closed passed", flush=True)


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
