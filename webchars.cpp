////////////////////////////////////////////////////////////////////////////////
// Psycho: HD characters for the browser build. See webchars.h.
////////////////////////////////////////////////////////////////////////////////
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <string.h>
#include <vector>
#include "webchars.h"

extern uint8_t* rspWebScreenBuffer(int* pW, int* pH);	// Bdisp.cpp

namespace
	{
	const int K = WEBCHAR_K;

	bool				bEnabled = false;	// Page wants HD characters (checked each present).
	uint8_t*			pScreen = NULL;	// The 8-bit screen buffer.
	int				W = 0, H = 0;		// Its size.

	// Per screen pixel, valid when aStamp[p] == ulFrame:
	std::vector<uint32_t>	aStamp;
	std::vector<uint8_t>		aUnder;	// What was there before the first character drew on it.
	std::vector<uint8_t>		aExpect;	// What a character (or the background, at an HD edge) left there.
	std::vector<int32_t>		aTouched;// Pixels stamped this frame.
	uint32_t						ulFrame = 1;
	int	sMinX, sMinY, sMaxX, sMaxY;	// Bounding box of aTouched.

	std::vector<uint8_t>		aHD;		// HD layer, (K*W) x (K*H), 0 = no character.
	std::vector<uint8_t>		aOut;		// Frame with the characters taken out.

	// Snapshot of the area a sprite can draw on.
	std::vector<uint8_t>		aSnap;
	int	sSnapX, sSnapY, sSnapW = 0, sSnapH = 0;

	bool EnsureBuffers(void)
		{
		int w, h;
		uint8_t* p = rspWebScreenBuffer(&w, &h);
		if (p == NULL || w <= 0 || h <= 0)
			return false;
		if (p != pScreen || w != W || h != H)
			{
			pScreen = p; W = w; H = h;
			aStamp.assign((size_t)W * H, 0);
			aUnder.assign((size_t)W * H, 0);
			aExpect.assign((size_t)W * H, 0);
			aHD.assign((size_t)W * H * K * K, 0);
			aOut.assign((size_t)W * H, 0);
			aTouched.clear();
			ulFrame = 1;
			}
		return true;
		}

	inline void ClearHD(int p)
		{
		int x = (p % W) * K, y = (p / W) * K;
		uint8_t* d = &aHD[(size_t)y * W * K + x];
		for (int j = 0; j < K; j++, d += W * K)
			memset(d, 0, K);
		}

	// Start tracking pixel p this frame (or again, if something that is not a
	// character drew over it since a character did), with u underneath.
	inline void Claim(int p, uint8_t u)
		{
		if (aStamp[p] != ulFrame)
			{
			if (aTouched.empty())
				{
				sMinX = sMaxX = p % W; sMinY = sMaxY = p / W;
				}
			else
				{
				int x = p % W, y = p / W;
				if (x < sMinX) sMinX = x; if (x > sMaxX) sMaxX = x;
				if (y < sMinY) sMinY = y; if (y > sMaxY) sMaxY = y;
				}
			aStamp[p] = ulFrame;
			aTouched.push_back(p);
			}
		else if (aExpect[p] == u)
			return;	// Still as the last character left it: keep its HD pixels.
		aUnder[p] = u;
		aExpect[p] = u;
		ClearHD(p);
		}
	}

bool WebCharsActive(const RImage* pimDst)
	{
	if (!bEnabled || pimDst == NULL || pimDst->m_pData == NULL)
		return false;
	if (!EnsureBuffers())
		return false;
	return pimDst->m_pData == pScreen && pimDst->m_lPitch == W && pimDst->m_sHeight <= H;
	}

void WebCharsBeforeRender(const RImage* pimDst, int16_t sX, int16_t sY, int16_t sW, int16_t sH, const RRect* prcClip)
	{
	// Grow by a pixel for rounding, then clip.
	int x0 = sX - 1, y0 = sY - 1, x1 = sX + sW + 1, y1 = sY + sH + 1;
	if (prcClip)
		{
		if (x0 < prcClip->sX) x0 = prcClip->sX;
		if (y0 < prcClip->sY) y0 = prcClip->sY;
		if (x1 > prcClip->sX + prcClip->sW) x1 = prcClip->sX + prcClip->sW;
		if (y1 > prcClip->sY + prcClip->sH) y1 = prcClip->sY + prcClip->sH;
		}
	if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
	if (x1 > W) x1 = W; if (y1 > H) y1 = H;
	sSnapW = sSnapH = 0;
	if (x1 <= x0 || y1 <= y0)
		return;
	sSnapX = x0; sSnapY = y0; sSnapW = x1 - x0; sSnapH = y1 - y0;
	aSnap.resize((size_t)sSnapW * sSnapH);
	for (int y = 0; y < sSnapH; y++)
		memcpy(&aSnap[(size_t)y * sSnapW], pScreen + (size_t)(sSnapY + y) * W + sSnapX, sSnapW);
	}

void WebCharsAfterRender(void)
	{
	for (int y = 0; y < sSnapH; y++)
		{
		const uint8_t* before = &aSnap[(size_t)y * sSnapW];
		int p = (sSnapY + y) * W + sSnapX;
		for (int x = 0; x < sSnapW; x++, p++)
			{
			if (pScreen[p] != before[x])
				{
				Claim(p, before[x]);
				aExpect[p] = pScreen[p];
				}
			}
		}
	sSnapW = sSnapH = 0;
	}

void WebCharsPutHD(const RImage* pimSrc, int16_t sSrcX, int16_t sSrcY, int16_t sW, int16_t sH,
	int32_t lDstX, int32_t lDstY, const RRect* prcClip)
	{
	int cx0 = 0, cy0 = 0, cx1 = W * K, cy1 = H * K;
	if (prcClip)
		{
		cx0 = MAX(cx0, prcClip->sX * K); cy0 = MAX(cy0, prcClip->sY * K);
		cx1 = MIN(cx1, (prcClip->sX + prcClip->sW) * K); cy1 = MIN(cy1, (prcClip->sY + prcClip->sH) * K);
		}
	// Clip the source to its image.
	int sx0 = MAX(0, (int)sSrcX), sy0 = MAX(0, (int)sSrcY);
	int sx1 = MIN((int)pimSrc->m_sWidth, sSrcX + sW), sy1 = MIN((int)pimSrc->m_sHeight, sSrcY + sH);
	for (int sy = sy0; sy < sy1; sy++)
		{
		int dy = lDstY + (sy - sSrcY);
		if (dy < cy0 || dy >= cy1)
			continue;
		const uint8_t* s = pimSrc->m_pData + (size_t)sy * pimSrc->m_lPitch;
		for (int sx = sx0; sx < sx1; sx++)
			{
			uint8_t c = s[sx];
			if (c == 0)
				continue;
			int dx = lDstX + (sx - sSrcX);
			if (dx < cx0 || dx >= cx1)
				continue;
			int p = (dy / K) * W + dx / K;
			// A pixel the low-res character missed shows what is under it.
			Claim(p, pScreen[p]);
			aHD[(size_t)dy * W * K + dx] = c;
			}
		}
	}

const uint8_t* WebCharsFrame(const uint8_t* pFrame, int w, int h)
	{
	const uint8_t* pResult = pFrame;
	bool bWanted = EM_ASM_INT({ return Module.psychoCharFrame && Module.psychoChars !== 'original' ? 1 : 0; }) != 0;

	if (!aTouched.empty() && pFrame == pScreen && w == W && h == H)
		{
		// Keep only the pixels nothing else has drawn over since.
		memcpy(&aOut[0], pFrame, (size_t)W * H);
		for (size_t i = 0; i < aTouched.size(); i++)
			{
			int p = aTouched[i];
			if (pFrame[p] == aExpect[p])
				aOut[p] = aUnder[p];
			else
				ClearHD(p);
			}
		pResult = &aOut[0];
		EM_ASM({ Module.psychoCharFrame($0, $1, $2, $3, $4, $5, $6, $7); },
			&aHD[0], K, sMinX * K, sMinY * K, (sMaxX + 1) * K, (sMaxY + 1) * K, W, H);
		for (size_t i = 0; i < aTouched.size(); i++)
			ClearHD(aTouched[i]);
		}
	else if (bEnabled && W > 0)
		{
		EM_ASM({ if (Module.psychoCharFrame) Module.psychoCharFrame(0, $0, 0, 0, 0, 0, $1, $2); }, K, W, H);
		}
	aTouched.clear();
	if (++ulFrame == 0)
		{
		aStamp.assign(aStamp.size(), 0);
		ulFrame = 1;
		}
	bEnabled = bWanted;
	return pResult;
	}
#endif
