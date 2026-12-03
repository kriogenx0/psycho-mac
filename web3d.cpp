////////////////////////////////////////////////////////////////////////////////
// Psycho: 3D view support (browser build only).
//
// The engine keeps running exactly as before: it moves every thing, runs the
// AI and draws its usual 2D frame. While it draws, this file records what a
// 3D renderer on the page needs to draw the same moment in 3D:
//
//  - every 3D sprite the scene renders (people, weapons, items): which
//    model frame it uses (RSop points, RMesh triangles, RTexture colours,
//    all static game data the page reads straight out of wasm memory), its
//    full transform and its position in the realm;
//  - bodies the engine paints into the background when they die
//    (DeadRender3D), kept for the rest of the level;
//  - on request, the level itself: its background image and a grid of the
//    terrain heights from the attribute map.
//
// rspPresentFrame() (Bdisp.cpp) calls rspWeb3DFrame() once per frame, which
// hands the recorded list to Module.psycho3DFrame (web/psycho-3d.js).
////////////////////////////////////////////////////////////////////////////////
#ifdef __EMSCRIPTEN__

#include <emscripten.h>
#include <string.h>
#include <math.h>

#include "RSPiX.h"
#include "realm.h"
#include "hood.h"
#include "scene.h"
#include "thing.h"
#include "Thing3d.h"
#include "web3d.h"

// The page reads these structures straight out of wasm memory.
#include <stddef.h>
static_assert(sizeof (RP3d) == 16, "RP3d is x, y, z, w floats");

// One recorded model, as the page reads it (all 4-byte fields).
struct Web3DItem
	{
	float		m[12];		// Model -> realm-relative transform (3 rows of 4), scaled to realm units.
	float		pos[3];		// Realm position of the model's origin (x, y up, z towards the viewer).
	uint32_t	pts;			// RP3d array: points of this animation frame.
	int32_t	numPts;
	uint32_t	tris;			// U16 array: 3 point indices per triangle.
	int32_t	numTris;
	uint32_t	colors;		// uint8 array: a palette index per triangle (or 0).
	int32_t	bright;		// Brightness offset the engine used.
	int32_t	thing;		// Instance id of the owning thing (0 if none).
	int32_t	flags;		// 1 = high intensity, 2 = dead body, 4 = child of another model.
	int32_t	classId;		// CThing class id of the owning thing (-1 if none).
	float		rot;			// Owning thing's facing (degrees, CThing3d only).
	};

#define WEB3D_MAX_ITEMS	4096
#define WEB3D_MAX_DEAD	2048

static Web3DItem	ms_aItems[WEB3D_MAX_ITEMS];
static int32_t		ms_lNumItems	= 0;
static Web3DItem	ms_aDead[WEB3D_MAX_DEAD];
static int32_t		ms_lNumDead		= 0;
static int32_t		ms_lDeadSerial	= 0;		// Bumped whenever the dead list changes.
static bool			ms_bInDeadRender	= false;
static CRealm*		ms_prealm		= NULL;
static CHood*		ms_phoodDead	= NULL;	// Hood the dead list belongs to.
static uint32_t	ms_u32Frame		= 1;
static uint32_t	ms_u32ItemsFrame	= 0;		// Frame the item list was recorded in.
static bool			ms_bEnabled		= false;

// The page turns recording on only while the 3D view is in use.
extern "C" EMSCRIPTEN_KEEPALIVE void psycho3d_enable(int on)
	{
	ms_bEnabled	= on != 0;
	}

bool rspWeb3DEnabled(void)
	{
	return ms_bEnabled;
	}

static int32_t	ms_alView[6];	// Scene x, y, w, h of the 2D view just drawn, and its x, y on screen.
static int32_t	ms_lLevelSerial	= 0;

void rspWeb3DBeginScene(CHood* phood, int16_t sX, int16_t sY, int16_t sW, int16_t sH, int16_t sDstX, int16_t sDstY)
	{
	ms_alView[4]	= sDstX;
	ms_alView[5]	= sDstY;
	ms_alView[0]	= sX;
	ms_alView[1]	= sY;
	ms_alView[2]	= sW;
	ms_alView[3]	= sH;
	ms_lNumItems		= 0;
	ms_u32ItemsFrame	= ms_u32Frame;
	if (phood)
		{
		ms_prealm	= phood->m_pRealm;
		if (phood != ms_phoodDead)
			{
			ms_phoodDead	= phood;
			ms_lNumDead		= 0;
			ms_lLevelSerial++;
			ms_lDeadSerial++;
			}
		}
	}

void rspWeb3DBeginDead(bool bDead)
	{
	ms_bInDeadRender	= bDead;
	}

// Find the realm position of the thing owning the top-level sprite.
static void ThingPos(CSprite* pspr, CRealm* prealm, float* pfPos)
	{
	CThing*	pthing	= pspr->m_pthing;
	double	dX		= CThing::InvalidPosition;
	double	dY		= CThing::InvalidPosition;
	double	dZ		= CThing::InvalidPosition;
	if (pthing)
		{
		dX	= pthing->GetX();
		dY	= pthing->GetY();
		dZ	= pthing->GetZ();
		}
	if (dX == CThing::InvalidPosition || dY == CThing::InvalidPosition || dZ == CThing::InvalidPosition)
		{
		// Undo Map3Dto2D(): x2 = x, y2 = sin * z - cos * y, with z = priority.
		int16_t	sRot	= prealm && prealm->m_phood ? prealm->m_phood->GetRealmRotX() : 45;
		double	dS		= SINQ[sRot];
		double	dC		= COSQ[sRot];
		dX	= pspr->m_sX2;
		dZ	= pspr->m_sPriority;
		dY	= dC != 0.0 ? (dS * dZ - pspr->m_sY2) / dC : 0.0;
		}
	pfPos[0]	= (float)dX;
	pfPos[1]	= (float)dY;
	pfPos[2]	= (float)dZ;
	}

void rspWeb3DNoteModel(CSprite3* ps3, RTransform* ptrans, double dScale)
	{
	if (!ms_bEnabled)
		return;

	Web3DItem*	pitem;
	if (ms_bInDeadRender)
		{
		if (ms_lNumDead >= WEB3D_MAX_DEAD)
			{
			// Forget the oldest bodies.
			memmove(ms_aDead, ms_aDead + WEB3D_MAX_DEAD / 4, sizeof (Web3DItem) * (WEB3D_MAX_DEAD - WEB3D_MAX_DEAD / 4));
			ms_lNumDead	-= WEB3D_MAX_DEAD / 4;
			}
		pitem	= &ms_aDead[ms_lNumDead++];
		ms_lDeadSerial++;
		}
	else
		{
		if (ms_lNumItems >= WEB3D_MAX_ITEMS)
			return;
		pitem	= &ms_aItems[ms_lNumItems++];
		}

	// Top-level sprite, for the position.
	CSprite*	psprTop	= ps3;
	while (psprTop->m_psprParent)
		psprTop	= psprTop->m_psprParent;

	for (int i = 0; i < 12; i++)
		pitem->m[i]	= (float)(ptrans->T[i] * dScale);
	ThingPos(psprTop, ms_prealm, pitem->pos);
	pitem->pts		= (uint32_t)(uintptr_t)ps3->m_psop->m_pArray;
	pitem->numPts	= ps3->m_psop->m_lNum;
	pitem->tris		= (uint32_t)(uintptr_t)ps3->m_pmesh->m_pArray;
	pitem->numTris	= ps3->m_pmesh->m_sNum;
	pitem->colors	= (uint32_t)(uintptr_t)(ps3->m_ptex->m_sNum >= ps3->m_pmesh->m_sNum ? ps3->m_ptex->m_pIndices : NULL);
	pitem->bright	= ps3->m_sBrightness;
	pitem->thing	= psprTop->m_pthing ? psprTop->m_pthing->GetInstanceID() : 0;
	pitem->classId	= psprTop->m_pthing ? psprTop->m_pthing->GetClassID() : -1;
	pitem->rot		= 0.0f;
	if (psprTop->m_pthing && psprTop->m_pthing->GetClassID() == CThing::CDudeID)
		pitem->rot	= (float)static_cast<CThing3d*>(psprTop->m_pthing)->m_dRot;
	pitem->flags	= ((ps3->m_sInFlags & CSprite::InHighIntensity) ? 1 : 0)
						| (ms_bInDeadRender ? 2 : 0)
						| (ps3->m_psprParent ? 4 : 0);
	}

// Level description for the page. Rebuilt on request (once per level).
static struct
	{
	uint32_t	bg;			// Background pixels (8-bit palette indices), or 0.
	int32_t	bgW, bgH, bgPitch;
	int32_t	rotX;			// Realm view angle in degrees (Map3Dto2D).
	int32_t	scaleHeights;	// Attribute heights are scaled by 1/cos(rotX).
	float		scale3d;		// The hood's 3D model scale.
	uint32_t	grid;			// uint16 per cell: height (low 8 bits) | not-walkable (0x100) | light (0x200).
	int32_t	gridW, gridH, gridStep;
	uint32_t	name;			// Hood base name (C string), e.g. "res/hoods/homer/homer".
	} ms_level;
static U16*	ms_pu16Grid	= NULL;

extern "C" EMSCRIPTEN_KEEPALIVE uintptr_t psycho3d_level(int step)
	{
	memset(&ms_level, 0, sizeof (ms_level));
	if (!ms_prealm || !ms_prealm->m_phood || !ms_prealm->m_pTerrainMap)
		return 0;
	CHood*	phood	= ms_prealm->m_phood;
	RImage*	pim	= phood->m_pimBackground;
	if (pim && pim->m_pData && pim->m_type == RImage::BMP8)
		{
		ms_level.bg			= (uint32_t)(uintptr_t)pim->m_pData;
		ms_level.bgW		= pim->m_sWidth;
		ms_level.bgH		= pim->m_sHeight;
		ms_level.bgPitch	= pim->m_lPitch;
		}
	ms_level.rotX			= phood->GetRealmRotX();
	ms_level.scaleHeights	= phood->m_sScaleAttribHeights != FALSE;
	ms_level.scale3d		= (float)phood->m_dScale3d;
	ms_level.name			= (uint32_t)(uintptr_t)phood->GetBaseName();

	if (step < 1) step = 4;
	RMultiGrid*	pgrid	= ms_prealm->m_pTerrainMap;
	int32_t	lW	= (pgrid->m_sWidth + step - 1) / step;
	int32_t	lH	= (pgrid->m_sHeight + step - 1) / step;
	free(ms_pu16Grid);
	ms_pu16Grid	= (U16*)malloc(sizeof (U16) * lW * lH);
	if (!ms_pu16Grid)
		return 0;
	for (int32_t y = 0; y < lH; y++)
		for (int32_t x = 0; x < lW; x++)
			{
			// Sample the middle of each cell.
			int16_t	sX	= (int16_t)MIN(x * step + step / 2, pgrid->m_sWidth - 1);
			int16_t	sY	= (int16_t)MIN(y * step + step / 2, pgrid->m_sHeight - 1);
			U16	u16	= (U16)pgrid->GetVal(sX, sY, REALM_ATTR_NOT_WALKABLE);
			ms_pu16Grid[y * lW + x]	= (u16 & REALM_ATTR_HEIGHT_MASK) | (u16 & (REALM_ATTR_NOT_WALKABLE | REALM_ATTR_LIGHT_BIT));
			}
	ms_level.grid		= (uint32_t)(uintptr_t)ms_pu16Grid;
	ms_level.gridW		= lW;
	ms_level.gridH		= lH;
	ms_level.gridStep	= step;
	return (uintptr_t)&ms_level;
	}

// Mouse aim through the 3D view: the page casts the cursor into the level
// and gives the realm point it hits; GetLocalInput() (input.cpp) aims there.
static bool		ms_bAim	= false;
static double	ms_dAimX, ms_dAimY, ms_dAimZ;

extern "C" EMSCRIPTEN_KEEPALIVE void psycho3d_set_aim(int valid, double dX, double dY, double dZ)
	{
	ms_bAim	= valid != 0;
	ms_dAimX	= dX;
	ms_dAimY	= dY;
	ms_dAimZ	= dZ;
	}

bool rspWeb3DAim(double* pdX, double* pdY, double* pdZ)
	{
	if (!ms_bEnabled || !ms_bAim)
		return false;
	*pdX	= ms_dAimX;
	*pdY	= ms_dAimY;
	*pdZ	= ms_dAimZ;
	return true;
	}

// Called from rspPresentFrame() once per frame.
void rspWeb3DFrame(const void* pvPalette, int lW, int lH)
	{
	if (ms_bEnabled && EM_ASM_INT({ return Module.psycho3DFrame ? 1 : 0; }))
		{
		const bool	bFresh	= ms_u32ItemsFrame == ms_u32Frame && ms_prealm != NULL;
		EM_ASM({ Module.psycho3DFrame({ fresh: $0, items: $1, numItems: $2, dead: $3, numDead: $4,
				deadSerial: $5, levelSerial: $6, view: $7, palette: $8, itemSize: $9, dudeClass: $10, frameW: $11, frameH: $12, hood: $13 }); },
			bFresh ? 1 : 0,
			ms_aItems, bFresh ? ms_lNumItems : 0,
			ms_aDead, ms_lNumDead, ms_lDeadSerial, ms_lLevelSerial,
			ms_alView, pvPalette, (int)sizeof (Web3DItem), (int)CThing::CDudeID, lW, lH, ms_phoodDead);
		}
	ms_u32Frame++;
	}

#endif	// __EMSCRIPTEN__
