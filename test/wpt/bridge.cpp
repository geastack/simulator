// SPDX-License-Identifier: Apache-2.0
// Test-only document loader. Layout, CSS resolution and painting stay in Gea.
#include <emscripten/emscripten.h>
#include "ui/document.h"
#include "ui/tree_internal.h"
#include "ui/internal.h"
#include "ui/style.h"
#include "pixel.h"
#include "display.h"
#include "canvas.h"
#include "web_display.h"
#include "graphics/font.h"
#include <string>
#include <vector>
#include <memory>
#include <algorithm>
#include <cctype>

namespace {
struct TestFont { std::string family; std::vector<std::uint8_t> bytes; };
std::vector<TestFont> testFonts;
// Pinned images by their path from the WPT root. The engine caches decoded
// images by byte pointer, so every buffer keeps its address once added.
struct TestImage { std::string path; std::unique_ptr<std::vector<std::uint8_t>> bytes; };
std::vector<TestImage> testImages;
std::string fontKey(const char *name) {
  std::string key(name ? name : "");
  std::transform(key.begin(), key.end(), key.begin(), [](unsigned char c) { return std::tolower(c); });
  return key;
}
}
namespace gea::framework::graphics::generated {
void ensureLinked() {}
int lookupFontFamily(const char *family) {
  const auto key = fontKey(family);
  for (std::size_t i = 0; i < testFonts.size(); ++i) if (testFonts[i].family == key) return static_cast<int>(i);
  return -1;
}
const char *lookupFontFamilyName(int id) {
  return id >= 0 && static_cast<std::size_t>(id) < testFonts.size() ? testFonts[id].family.c_str() : nullptr;
}
const std::uint8_t *lookupRuntimeTtfFontForFamily(int id, unsigned long *length) {
  if (length) *length = 0;
  if (id < 0 || static_cast<std::size_t>(id) >= testFonts.size()) return nullptr;
  const auto &bytes = testFonts[id].bytes;
  if (length) *length = bytes.size();
  return bytes.data();
}
// Browser reftest harnesses draw Ahem without antialiasing (Gecko's
// gfx.font_rendering.ahem_antialias_none), so its 0.8em ascent leaves no
// partial rows at sizes such as 16px.
bool runtimeTtfFontAntialiased(int id) {
  return id < 0 || static_cast<std::size_t>(id) >= testFonts.size() || testFonts[id].family != "ahem";
}
}
namespace gea::framework::app::generated { void drainMicrotasks() {} }
// The host resolves an image path (url(), src) through the asset table an app
// build generates; the rig's table is the document's pinned images.
extern "C" bool gea_embedded_asset_lookup(const char *path, const unsigned char **data, unsigned long *length) {
  for (const auto &image : testImages)
    if (path && image.path == path) {
      *data = image.bytes->data();
      *length = image.bytes->size();
      return true;
    }
  return false;
}
using namespace gea::embedded::ui;

extern "C" {
EMSCRIPTEN_KEEPALIVE int wpt_init(int width, int height) {
  if (width < 1 || height < 1 || !web_display_resize(width, height)) return 0;
  setViewportMetrics(width, height, 1.0);
  // HTML defaults stay in the loader; the shared cascade resolves their em
  // lengths and keeps them below every author rule, including '* {margin:0}'.
  auto &sheet = StyleSheet::instance();
  sheet.registerUserAgentElementRule("p", "display", "block");
  sheet.registerUserAgentElementRule("p", "margin-top", "1em");
  sheet.registerUserAgentElementRule("p", "margin-bottom", "1em");
  sheet.registerUserAgentElementRule("aside", "display", "block");
  sheet.registerUserAgentElementRule("article", "display", "block");
  sheet.registerUserAgentElementRule("strong", "font-weight", "bold");
  sheet.registerUserAgentElementRule("b", "font-weight", "bold");
  for (const char *tag : {"em", "i"}) sheet.registerUserAgentElementRule(tag, "font-style", "italic");
  // HTML 15.3.6: headings are bold blocks with these sizes and margins.
  struct Heading { const char *tag, *size, *margin; };
  for (const Heading &h : {Heading{"h1", "2em", "0.67em"}, Heading{"h2", "1.5em", "0.83em"}, Heading{"h3", "1.17em", "1em"},
                           Heading{"h4", "1em", "1.33em"}, Heading{"h5", "0.83em", "1.67em"}, Heading{"h6", "0.67em", "2.33em"}}) {
    sheet.registerUserAgentElementRule(h.tag, "display", "block");
    sheet.registerUserAgentElementRule(h.tag, "font-size", h.size);
    sheet.registerUserAgentElementRule(h.tag, "margin-top", h.margin);
    sheet.registerUserAgentElementRule(h.tag, "margin-bottom", h.margin);
    sheet.registerUserAgentElementRule(h.tag, "font-weight", "bold");
  }
  // HTML's table rendering (HTML 15.3.8). Cells take the middle alignment
  // their row group passes down by inheritance.
  sheet.registerUserAgentElementRule("table", "display", "table");
  sheet.registerUserAgentElementRule("table", "border-spacing", "2px");
  sheet.registerUserAgentElementRule("table", "border-collapse", "separate");
  sheet.registerUserAgentElementRule("table", "box-sizing", "border-box");
  sheet.registerUserAgentElementRule("caption", "display", "table-caption");
  sheet.registerUserAgentElementRule("caption", "text-align", "center");
  sheet.registerUserAgentElementRule("thead", "display", "table-header-group");
  sheet.registerUserAgentElementRule("tbody", "display", "table-row-group");
  sheet.registerUserAgentElementRule("tfoot", "display", "table-footer-group");
  sheet.registerUserAgentElementRule("tr", "display", "table-row");
  sheet.registerUserAgentElementRule("col", "display", "table-column");
  sheet.registerUserAgentElementRule("colgroup", "display", "table-column-group");
  for (const char *cell : {"td", "th"}) {
    sheet.registerUserAgentElementRule(cell, "display", "table-cell");
    sheet.registerUserAgentElementRule(cell, "padding", "1px");
    sheet.registerUserAgentElementRule(cell, "vertical-align", "middle");
  }
  sheet.registerUserAgentElementRule("th", "font-weight", "bold");
  sheet.registerUserAgentElementRule("th", "text-align", "center");
  // Elements HTML does not define are HTMLUnknownElement: inline unless styled.
  for (const char *tag : {"flexbox", "grid", "container", "item"}) sheet.registerUserAgentElementRule(tag, "display", "inline");
  return 1;
}
EMSCRIPTEN_KEEPALIVE int wpt_font(const char *family, const std::uint8_t *bytes, int length) {
  using namespace gea::framework::graphics;
  if (!family || !*family || !bytes || length < 12 || generated::lookupFontFamily(family) >= 0) return -1;
  // Copy into stable storage for the lifetime of this document/WASM instance.
  // The engine's existing TTF rasterizer owns all metrics and glyph coverage.
  const int id = static_cast<int>(testFonts.size());
  testFonts.push_back({fontKey(family), {bytes, bytes + length}});
  if (!FontRegistry::rasterizedFamily(id, 20).valid()) return -1;
  return id;
}
EMSCRIPTEN_KEEPALIVE int wpt_image(const char *path, const std::uint8_t *bytes, int length) {
  if (!path || !*path || !bytes || length <= 0) return -1;
  testImages.push_back({path, std::make_unique<std::vector<std::uint8_t>>(bytes, bytes + length)});
  return static_cast<int>(testImages.size()) - 1;
}
EMSCRIPTEN_KEEPALIVE int wpt_text(const char *text, int parent) {
  auto node = Document::instance().createText(text);
  if (node.id() < 0) return -1;
  Tree::instance().setTagName(node.id(), "#text");
  if (parent >= 0) NodeHandle(parent).appendChild(node);
  return node.id();
}
EMSCRIPTEN_KEEPALIVE int wpt_element(const char *tag, int parent) {
  auto node = Document::instance().createElement(tag);
  if (node.id() < 0) return -1;
  if (parent >= 0) NodeHandle(parent).appendChild(node);
  // HTML UA defaults at Gea's default-style priority, below author rules.
  auto &tree = Tree::instance();
  if (std::string(tag) == "body") {
    for (auto p : {Property::MarginTop, Property::MarginRight, Property::MarginBottom, Property::MarginLeft})
      tree.setDefaultStyle(node.id(), p, 8);
  }
  if (std::string(tag) == "html") {
    tree.setDefaultStyle(node.id(), Property::Color, gea::framework::graphics::pixel::nativeColor(0, 0, 0));
    tree.setDefaultStyle(node.id(), Property::FontSize, 16);
    const int serif = gea::framework::graphics::FontRegistry::familyId("serif");
    if (serif >= 0) tree.setDefaultStyle(node.id(), Property::FontId, serif);
  }
  return node.id();
}
EMSCRIPTEN_KEEPALIVE void wpt_attribute(int node, const char *name, const char *value) {
  NodeHandle(node).setAttribute(name, value);
}
EMSCRIPTEN_KEEPALIVE void wpt_rule(const char *selector, const char *property, const char *value) {
  const std::string text(selector);
  const auto simpleName = [](const std::string &s) {
    return !s.empty() && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isalnum(c) || c == '-' || c == '_'; });
  };
  // Use the public API's selector categories. Generic selectors intentionally
  // alias html/body to a native application's root; element rules match real
  // tags, which is what an imported HTML document needs.
  if (simpleName(text)) StyleSheet::instance().registerElementRule(text, property, value);
  else if (text.size() > 1 && text[0] == '.' && simpleName(text.substr(1))) StyleSheet::instance().registerRule(text.substr(1), property, value);
  else StyleSheet::instance().registerSelectorRule(text, property, value);
}
EMSCRIPTEN_KEEPALIVE void wpt_inline(int node, const char *property, const char *value) {
  NodeHandle(node).style().setProperty(property, value);
}
EMSCRIPTEN_KEEPALIVE void wpt_render(int root, int width, int height) {
  Tree::instance().mount(root, width, height);
  // The HTML viewport has a white canvas even when its root is zero-height
  // (e.g. an entirely absolutely positioned document). Reuse the engine's
  // recorded paint commands on that surface, without altering any node boxes.
  gea::platform::display::Display::canvas()->clear(0xffff);
  DisplayList::instance().replay();
}
EMSCRIPTEN_KEEPALIVE const uint16_t *wpt_pixels() { return web_display_pixels(); }
EMSCRIPTEN_KEEPALIVE int wpt_hover(int root, int width, int height, int x, int y) {
  auto &tree = Tree::instance();
  const int target = tree.pointerHover(x, y);
  tree.refresh(root, width, height);
  gea::platform::display::Display::canvas()->clear(0xffff);
  DisplayList::instance().replay();
  return target;
}
EMSCRIPTEN_KEEPALIVE int wpt_geometry(int id, int field) {
  const auto &n = Tree::instance().node(id);
  switch (field) {
    case 0: return n.layout.x;
    case 1: return n.layout.y;
    case 2: return n.layout.width;
    case 3: return n.layout.height;
    default: return -1;
  }
}
}
