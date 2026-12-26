import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_BODIES, BOT_SHAPES, botAvatarFavicon } from "./bot-avatar-shapes.ts";

function svgOf(shape: (typeof BOT_SHAPES)[number]): string {
  const href = botAvatarFavicon({ shape, color: 2 }, "#9366f7");
  assert.ok(href.startsWith("data:image/svg+xml,"));
  return decodeURIComponent(href.slice("data:image/svg+xml,".length));
}

test("标签页图标：每种身体都带身体的填充色和两只白眼睛", () => {
  for (const shape of BOT_SHAPES) {
    const svg = svgOf(shape);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">'));
    assert.ok(svg.includes('fill="#9366f7"'));
    assert.equal(svg.match(/fill="#ffffff"/g)?.length, 2);
  }
});

test("标签页图标：身体按形状数据画出来", () => {
  assert.match(svgOf("round"), /<circle cx="20" cy="20" r="18"\/>/);
  assert.match(svgOf("cloud"), /<circle cx="12.5" cy="23" r="9"\/>/);
  assert.match(svgOf("gear"), /transform="rotate\(60 20 20\)"/);
  assert.match(svgOf("pebble"), /<path d="M20 3\.5/);
  assert.equal(BOT_BODIES.gear.parts.filter((p) => p.kind === "rect").length, 6);
});
