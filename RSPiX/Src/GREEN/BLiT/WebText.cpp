////////////////////////////////////////////////////////////////////////////////
//
// WebText.cpp
// Psycho (browser build): high resolution text.
//
// The engine draws every glyph into an 8-bit buffer at 480 lines, so when the
// page scales the frame up, letters come out blocky. This file follows each
// glyph that RPrint draws (font, character, rectangle, colour, and the exact
// pixels it set) as it is copied from buffer to buffer by the BLiT routines.
// When a frame is presented, the glyphs that ended up in the screen buffer and
// whose pixels are still visible there are handed to the page
// (Module.psychoTextFrame), which redraws them at display resolution from the
// font's largest master glyph and paints over the original pixels.
//
// Bookkeeping only: nothing here changes what the engine draws, and a glyph
// that was painted over since is dropped when its pixels no longer match.
//
////////////////////////////////////////////////////////////////////////////////

#ifdef __EMSCRIPTEN__

#include <emscripten.h>
#include <string.h>
#include <algorithm>
#include <map>
#include <memory>
#include <unordered_map>
#include <vector>

#include "System.h"
#ifdef PATHS_IN_INCLUDES
	#include "GREEN/BLiT/BLIT.H"
	#include "GREEN/BLiT/Cfnt.h"
#else
	#include "BLIT.H"
	#include "Cfnt.h"
#endif

namespace
{
	struct Glyph
	{
		int16_t x, y, w, h;				// Where the whole glyph was drawn.
		int16_t cx0, cy0, cx1, cy1;	// The part of it that is in this buffer.
		uint8_t color;
		int32_t id;							// Master glyph id.
		std::shared_ptr<const std::vector<uint8_t> > mask;	// w*h, 1 = pixel set.
	};

	struct Buffer
	{
		std::vector<Glyph> glyphs;
		uint32_t touched;
	};

	const size_t MaxGlyphsPerBuffer = 4096;
	const size_t MaxBuffers = 256;

	std::unordered_map<const uint8_t*, Buffer> gBuffers;
	uint32_t gClock = 1;

	std::map<RImage*, int32_t> gIds;
	std::vector<bool> gExported;
	struct Master { RImage* glyph; RFont* font; int ch; };
	std::vector<Master> gMasters;

	RImage gScratch;

	bool Trackable(const RImage* pim)
	{
		return pim && pim->m_pData && pim->m_sDepth == 8 && pim->m_sWidth > 0 && pim->m_sHeight > 0
			&& pim->m_type != RImage::FSPR1 && pim->m_type != RImage::FSPR8;
	}

	// A cleared scratch buffer at least w x h.
	RImage* Scratch(int16_t w, int16_t h)
	{
		if (gScratch.m_pData == NULL || gScratch.m_sWidth < w || gScratch.m_sHeight < h)
		{
			int16_t nw = w, nh = h;
			if (gScratch.m_pData)
			{
				if (gScratch.m_sWidth > nw) nw = gScratch.m_sWidth;
				if (gScratch.m_sHeight > nh) nh = gScratch.m_sHeight;
				gScratch.DestroyData();
			}
			if (gScratch.CreateImage(nw, nh, RImage::BMP8) != 0) return NULL;
		}
		memset(gScratch.m_pData, 0, gScratch.m_lPitch * gScratch.m_sHeight);
		return &gScratch;
	}

	Buffer& Get(const RImage* pim)
	{
		if (gBuffers.size() >= MaxBuffers && gBuffers.find(pim->m_pData) == gBuffers.end())
		{
			// Forget the buffer used least recently.
			auto oldest = gBuffers.begin();
			for (auto it = gBuffers.begin(); it != gBuffers.end(); ++it)
				if (it->second.touched < oldest->second.touched) oldest = it;
			gBuffers.erase(oldest);
		}
		Buffer& b = gBuffers[pim->m_pData];
		b.touched = gClock;
		return b;
	}

	void Add(Buffer& b, const Glyph& g)
	{
		// The same glyph drawn again in the same place replaces the old record.
		for (size_t i = 0; i < b.glyphs.size(); i++)
		{
			const Glyph& o = b.glyphs[i];
			if (o.x == g.x && o.y == g.y && o.w == g.w && o.h == g.h)
			{
				b.glyphs.erase(b.glyphs.begin() + i);
				break;
			}
		}
		if (b.glyphs.size() >= MaxGlyphsPerBuffer)
			b.glyphs.erase(b.glyphs.begin(), b.glyphs.begin() + MaxGlyphsPerBuffer / 4);
		b.glyphs.push_back(g);
	}

	// Drop glyphs entirely inside a rectangle that was just overwritten.
	void Cover(Buffer& b, int x0, int y0, int x1, int y1)
	{
		size_t n = 0;
		for (size_t i = 0; i < b.glyphs.size(); i++)
		{
			const Glyph& g = b.glyphs[i];
			if (g.cx0 >= x0 && g.cy0 >= y0 && g.cx1 <= x1 && g.cy1 <= y1) continue;
			if (n != i) b.glyphs[n] = b.glyphs[i];
			n++;
		}
		b.glyphs.resize(n);
	}

	// Glyph ids are per drawn glyph image (one size of one character).
	int32_t GlyphId(RImage* pimGlyph, RFont* pFont, int ch)
	{
		auto it = gIds.find(pimGlyph);
		if (it != gIds.end()) return it->second;
		int32_t id = (int32_t)gMasters.size();
		gIds[pimGlyph] = id;
		Master m = { pimGlyph, pFont, ch };
		gMasters.push_back(m);
		gExported.push_back(false);
		return id;
	}

	// An FSPR1 glyph's pixels at its own size, 1 = set.
	bool Decode(RImage* pim, std::vector<uint8_t>& px)
	{
		if (!pim || pim->m_type != RImage::FSPR1 || pim->m_sWidth <= 0 || pim->m_sHeight <= 0) return false;
		RImage* s = Scratch(pim->m_sWidth, pim->m_sHeight);
		if (!s) return false;
		rspBlit((uint32_t)1, pim, s, (int16_t)0, (int16_t)0, pim->m_sWidth, pim->m_sHeight, (const RRect*)NULL);
		px.resize(pim->m_sWidth * pim->m_sHeight);
		for (int y = 0; y < pim->m_sHeight; y++)
			for (int x = 0; x < pim->m_sWidth; x++)
				px[y * pim->m_sWidth + x] = s->m_pData[y * s->m_lPitch + x] ? 1 : 0;
		return true;
	}

	// Send the page the most detailed version of a glyph, once: the largest
	// size of the same character in its font, if shrinking it gives the
	// glyph that was drawn (fonts may draw small sizes differently), else
	// the drawn glyph itself.
	void ExportMaster(int32_t id)
	{
		if (gExported[id]) return;
		gExported[id] = true;
		const Master& m = gMasters[id];
		std::vector<uint8_t> drawn, cand;
		if (!Decode(m.glyph, drawn)) return;
		const int dw = m.glyph->m_sWidth, dh = m.glyph->m_sHeight;
		std::vector<RImage*> sizes;
		for (RFont::RFontSet* set = m.font->m_pFontSets; set; set = set->m_pNext)
		{
			if (!set->m_ppimCharacters) continue;
			RImage* pim = set->m_ppimCharacters[m.ch];
			if (pim && pim != m.glyph && pim->m_type == RImage::FSPR1 && pim->m_sHeight > dh) sizes.push_back(pim);
		}
		std::sort(sizes.begin(), sizes.end(), [](RImage* a, RImage* b) { return a->m_sHeight > b->m_sHeight; });
		RImage* best = m.glyph;
		for (size_t i = 0; i < sizes.size(); i++)
		{
			if (!Decode(sizes[i], cand)) continue;
			const int cw = sizes[i]->m_sWidth, ch = sizes[i]->m_sHeight;
			int inter = 0, uni = 0;
			for (int y = 0; y < dh; y++)
				for (int x = 0; x < dw; x++)
				{
					int a = drawn[y * dw + x], b = cand[(y * ch / dh) * cw + (x * cw / dw)];
					inter += a & b; uni += a | b;
				}
			if (uni && inter * 100 >= uni * 80) { best = sizes[i]; break; }
		}
		if (best != m.glyph) Decode(best, cand); else cand = drawn;
		// The page shares one atlas entry between glyphs with the same master.
		EM_ASM({ if (Module.psychoTextGlyph) Module.psychoTextGlyph($0, $1, $2, $3, $4); },
			id, cand.data(), best->m_sWidth, best->m_sHeight, best);
	}

	std::vector<int32_t> gOut;
	std::vector<uint8_t> gMaskOut;
}

extern void rspWebTextGlyph(RImage* pimDst, int16_t sX, int16_t sY, int16_t sW, int16_t sH,
	uint32_t ulColor, RImage* pimGlyph, RFont* pFont, int16_t sChar)
{
	if (!Trackable(pimDst) || !pimGlyph || !pFont || sW <= 0 || sH <= 0) return;
	int x0 = sX < 0 ? 0 : sX, y0 = sY < 0 ? 0 : sY;
	int x1 = sX + sW > pimDst->m_sWidth ? pimDst->m_sWidth : sX + sW;
	int y1 = sY + sH > pimDst->m_sHeight ? pimDst->m_sHeight : sY + sH;
	if (x0 >= x1 || y0 >= y1) return;

	// The exact pixels this draw set: draw it again into a blank buffer.
	RImage* s = Scratch(sW, sH);
	if (!s) return;
	rspBlit((uint32_t)1, pimGlyph, s, (int16_t)0, (int16_t)0, sW, sH, (const RRect*)NULL);
	std::shared_ptr<std::vector<uint8_t> > mask(new std::vector<uint8_t>(sW * sH));
	int set = 0;
	for (int y = 0; y < sH; y++)
		for (int x = 0; x < sW; x++)
			set += ((*mask)[y * sW + x] = s->m_pData[y * s->m_lPitch + x] ? 1 : 0);
	if (!set) return;	// A space.

	Glyph g;
	g.x = sX; g.y = sY; g.w = sW; g.h = sH;
	g.cx0 = x0; g.cy0 = y0; g.cx1 = x1; g.cy1 = y1;
	g.color = (uint8_t)ulColor;
	g.id = GlyphId(pimGlyph, pFont, (uint8_t)sChar);
	g.mask = mask;
	Add(Get(pimDst), g);
}

extern void rspWebTextCopy(RImage* pimSrc, RImage* pimDst, int16_t sSrcX, int16_t sSrcY,
	int16_t sDstX, int16_t sDstY, int16_t sW, int16_t sH, bool bOpaque)
{
	if (!Trackable(pimDst) || sW <= 0 || sH <= 0) return;
	if (pimSrc && pimSrc->m_pData == pimDst->m_pData) return;
	auto dit = gBuffers.find(pimDst->m_pData);
	if (bOpaque && dit != gBuffers.end())
		Cover(dit->second, sDstX, sDstY, sDstX + sW, sDstY + sH);
	if (!Trackable(pimSrc)) return;
	auto sit = gBuffers.find(pimSrc->m_pData);
	if (sit == gBuffers.end() || sit->second.glyphs.empty()) return;
	sit->second.touched = gClock;
	const int dx = sDstX - sSrcX, dy = sDstY - sSrcY;
	// Copy the list first: Get() may rehash the map.
	std::vector<Glyph> src = sit->second.glyphs;
	Buffer& dst = Get(pimDst);
	for (size_t i = 0; i < src.size(); i++)
	{
		const Glyph& o = src[i];
		int x0 = o.cx0 > sSrcX ? o.cx0 : sSrcX, y0 = o.cy0 > sSrcY ? o.cy0 : sSrcY;
		int x1 = o.cx1 < sSrcX + sW ? o.cx1 : sSrcX + sW, y1 = o.cy1 < sSrcY + sH ? o.cy1 : sSrcY + sH;
		if (x0 >= x1 || y0 >= y1) continue;
		Glyph g = o;
		g.x += dx; g.y += dy;
		g.cx0 = x0 + dx; g.cy0 = y0 + dy; g.cx1 = x1 + dx; g.cy1 = y1 + dy;
		Add(dst, g);
	}
}

extern void rspWebTextClear(RImage* pimDst, int16_t sX, int16_t sY, int16_t sW, int16_t sH)
{
	if (!Trackable(pimDst) || sW <= 0 || sH <= 0) return;
	auto it = gBuffers.find(pimDst->m_pData);
	if (it != gBuffers.end())
		Cover(it->second, sX, sY, sX + sW, sY + sH);
}

// Called by rspPresentFrame() with the screen buffer. Keeps the glyphs whose
// pixels are still on screen and passes them to the page:
//   records: 10 ints each (x, y, w, h, clip x0, y0, x1, y1, colour, master id)
//   mask:    W x H bytes, 1 where a pixel belongs to a passed glyph.
extern void rspWebTextFrame(const uint8_t* pFrame, int W, int H)
{
	gClock++;
	if (!EM_ASM_INT({ return Module.psychoTextFrame && Module.psychoText !== 'original' ? 1 : 0; }))
		return;
	gOut.clear();
	if ((int)gMaskOut.size() != W * H) gMaskOut.assign(W * H, 0);
	else memset(gMaskOut.data(), 0, gMaskOut.size());

	auto it = gBuffers.find(pFrame);
	if (it != gBuffers.end())
	{
		// Newest first, so a glyph partly hidden under a later one (a drop
		// shadow under its letter) is judged only on the pixels left showing.
		// gMaskOut doubles as the "claimed by a later glyph" map.
		std::vector<Glyph>& gl = it->second.glyphs;
		std::vector<bool> keep(gl.size(), false);
		for (size_t i = gl.size(); i-- > 0; )
		{
			const Glyph& g = gl[i];
			int cx0 = g.cx0 < 0 ? 0 : g.cx0, cy0 = g.cy0 < 0 ? 0 : g.cy0;
			int cx1 = g.cx1 > W ? W : g.cx1, cy1 = g.cy1 > H ? H : g.cy1;
			int total = 0, hit = 0;
			const std::vector<uint8_t>& m = *g.mask;
			for (int y = cy0; y < cy1; y++)
				for (int x = cx0; x < cx1; x++)
					if (m[(y - g.y) * g.w + (x - g.x)] && !gMaskOut[y * W + x])
					{
						total++;
						if (pFrame[y * W + x] == g.color) hit++;
					}
			// Painted over (or never really shown): forget it.
			if (total == 0 || hit * 10 < total * 6) continue;
			keep[i] = true;
			for (int y = cy0; y < cy1; y++)
				for (int x = cx0; x < cx1; x++)
					if (m[(y - g.y) * g.w + (x - g.x)] && pFrame[y * W + x] == g.color)
						gMaskOut[y * W + x] = 1;
		}
		size_t n = 0;
		for (size_t i = 0; i < gl.size(); i++)
		{
			if (!keep[i]) continue;
			const Glyph& g = gl[i];
			ExportMaster(g.id);
			int32_t rec[10] = { g.x, g.y, g.w, g.h,
				g.cx0 < 0 ? 0 : g.cx0, g.cy0 < 0 ? 0 : g.cy0, g.cx1 > W ? W : g.cx1, g.cy1 > H ? H : g.cy1,
				g.color, g.id };
			gOut.insert(gOut.end(), rec, rec + 10);
			if (n != i) gl[n] = gl[i];
			n++;
		}
		gl.resize(n);
	}
	EM_ASM({ Module.psychoTextFrame($0, $1, $2); }, gOut.data(), (int)(gOut.size() / 10), gMaskOut.data());
}

// After a snapshot restore (web/psycho-extras.js) the page's glyph atlas
// belongs to another session; send every glyph again as it is next drawn.
extern void rspWebTextReset(void)
{
	std::fill(gExported.begin(), gExported.end(), false);
	EM_ASM({ if (Module.psychoTextReset) Module.psychoTextReset(); });
}

#endif // __EMSCRIPTEN__
