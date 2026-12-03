////////////////////////////////////////////////////////////////////////////////
// forge anim <out base> <in.psyanim>
//
// Converts a .psyanim file written by tools/forge/models.py into the engine's
// 3D animation resources:
//   <base>.sop      points per frame          RChannel<RSop>
//   <base>.mesh     triangles per frame       RChannel<RMesh>
//   <base>.tex      triangle colours          RChannel<RTexture>
//   <base>.bounds   bounding sphere           RChannel<RP3d>
//   <base>_<name>.trans   rigid transforms    RChannel<RTransform>
//   <base>_<name>.event   event states        RChannel<U8>
//
// .psyanim layout (little endian):
//   char[8] "PSYANIM1"
//   u32 frames, u32 interval_ms, u32 points, u32 tris
//   u16 tris*3 vertex indices
//   u8  tris colour indices
//   f32 frames*points*3 positions
//   f32 frames*4 bounds (x, y, z, radius)
//   u32 transforms; each: char[32] name, f32 frames*16 matrix
//   u32 events;     each: char[32] name, u8 frames
//
// forge tex <out.tex> <in.bin>
//   <in.bin>: u32 tris, then u8 colour indices.  Writes a one item texture
//   channel (used for alternate skins such as the player's main_colorN.tex).
////////////////////////////////////////////////////////////////////////////////

#include "forge.h"

#include <string>
#include <vector>

namespace
	{
	struct Reader
		{
		FILE* fp;
		bool ok;
		template <class T> T Get()
			{
			T v;
			if (fread(&v, sizeof(T), 1, fp) != 1) { ok = false; memset(&v, 0, sizeof(v)); }
			return v;
			}
		void Bytes(void* p, size_t n)
			{
			if (fread(p, 1, n, fp) != n) ok = false;
			}
		};

	template <class T>
	int SaveChannel(RChannel<T>& chan, const std::string& strPath)
		{
		RFile file;
		if (!OpenOut(&file, strPath.c_str()))
			return Fail("can't write %s", strPath.c_str());
		int16_t sRes = chan.Save(&file);
		file.Close();
		return sRes ? Fail("save failed: %s", strPath.c_str()) : 0;
		}

	template <class T>
	void InitChannel(RChannel<T>& chan, uint32_t ulFrames, uint32_t ulInterval)
		{
		chan.CreateItems(ulFrames);
		chan.SetResolution(ulInterval);
		chan.SetTotalTime(ulFrames * ulInterval);
		}
	}

int CmdAnim(int argc, char** argv)
	{
	if (argc < 2)
		return Fail("usage: anim <out base> <in.psyanim>");
	std::string strBase = argv[0];

	Reader rd;
	rd.fp = fopen(argv[1], "rb");
	rd.ok = rd.fp != NULL;
	if (!rd.ok)
		return Fail("can't read %s", argv[1]);

	char acMagic[8];
	rd.Bytes(acMagic, 8);
	if (memcmp(acMagic, "PSYANIM1", 8) != 0)
		return Fail("%s: not a psyanim file", argv[1]);
	uint32_t ulFrames = rd.Get<uint32_t>();
	uint32_t ulInterval = rd.Get<uint32_t>();
	uint32_t ulPoints = rd.Get<uint32_t>();
	uint32_t ulTris = rd.Get<uint32_t>();
	if (ulFrames == 0 || ulInterval == 0 || ulPoints == 0 || ulTris == 0 || ulPoints > 65535 || ulTris > 32767)
		return Fail("%s: bad header", argv[1]);

	std::vector<uint16_t> vIdx(ulTris * 3);
	rd.Bytes(&vIdx[0], vIdx.size() * 2);
	std::vector<uint8_t> vCol(ulTris);
	rd.Bytes(&vCol[0], vCol.size());

	RMesh mesh((int16_t)ulTris);
	memcpy(mesh.m_pArray, &vIdx[0], vIdx.size() * 2);
	RTexture tex((int16_t)ulTris);
	memcpy(tex.m_pIndices, &vCol[0], ulTris);

	RChannel<RSop> chanSop(RChannel_Array);
	RChannel<RMesh> chanMesh(RChannel_Array);
	RChannel<RTexture> chanTex(RChannel_Array);
	RChannel<RP3d> chanBounds(RChannel_Array);
	InitChannel(chanSop, ulFrames, ulInterval);
	InitChannel(chanMesh, ulFrames, ulInterval);
	InitChannel(chanTex, ulFrames, ulInterval);
	InitChannel(chanBounds, ulFrames, ulInterval);

	std::vector<float> vPos(ulPoints * 3);
	for (uint32_t f = 0; f < ulFrames; f++)
		{
		rd.Bytes(&vPos[0], vPos.size() * 4);
		RSop sop(ulPoints);
		for (uint32_t p = 0; p < ulPoints; p++)
			{
			sop.m_pArray[p].x = vPos[p * 3 + 0];
			sop.m_pArray[p].y = vPos[p * 3 + 1];
			sop.m_pArray[p].z = vPos[p * 3 + 2];
			sop.m_pArray[p].w = 1;
			}
		chanSop.SetItem(f, &sop);
		chanMesh.SetItem(f, &mesh);
		chanTex.SetItem(f, &tex);
		}
	for (uint32_t f = 0; f < ulFrames; f++)
		{
		float af[4];
		rd.Bytes(af, sizeof(af));
		RP3d pt;
		pt.x = af[0]; pt.y = af[1]; pt.z = af[2]; pt.w = af[3];
		chanBounds.SetItem(f, &pt);
		}

	if (SaveChannel(chanSop, strBase + ".sop")) return 1;
	if (SaveChannel(chanMesh, strBase + ".mesh")) return 1;
	if (SaveChannel(chanTex, strBase + ".tex")) return 1;
	if (SaveChannel(chanBounds, strBase + ".bounds")) return 1;

	uint32_t ulTrans = rd.Get<uint32_t>();
	for (uint32_t t = 0; t < ulTrans && rd.ok; t++)
		{
		char acName[33] = {0};
		rd.Bytes(acName, 32);
		RChannel<RTransform> chan(RChannel_Array);
		InitChannel(chan, ulFrames, ulInterval);
		for (uint32_t f = 0; f < ulFrames; f++)
			{
			float af[16];
			rd.Bytes(af, sizeof(af));
			RTransform trans;
			for (int i = 0; i < 16; i++)
				trans.T[i] = af[i];
			chan.SetItem(f, &trans);
			}
		if (SaveChannel(chan, strBase + "_" + acName + ".trans")) return 1;
		}

	uint32_t ulEvents = rd.Get<uint32_t>();
	for (uint32_t e = 0; e < ulEvents && rd.ok; e++)
		{
		char acName[33] = {0};
		rd.Bytes(acName, 32);
		RChannel<U8> chan(RChannel_Array);
		InitChannel(chan, ulFrames, ulInterval);
		for (uint32_t f = 0; f < ulFrames; f++)
			{
			U8 u8 = rd.Get<uint8_t>();
			chan.SetItem(f, &u8);
			}
		if (SaveChannel(chan, strBase + "_" + acName + ".event")) return 1;
		}

	fclose(rd.fp);
	return rd.ok ? 0 : Fail("%s: truncated", argv[1]);
	}

int CmdTex(int argc, char** argv)
	{
	if (argc < 2)
		return Fail("usage: tex <out.tex> <in.bin>");
	FILE* fp = fopen(argv[1], "rb");
	if (fp == NULL)
		return Fail("can't read %s", argv[1]);
	uint32_t ulTris = 0;
	if (fread(&ulTris, 4, 1, fp) != 1 || ulTris == 0 || ulTris > 32767)
		return Fail("%s: bad header", argv[1]);
	RTexture tex((int16_t)ulTris);
	size_t got = fread(tex.m_pIndices, 1, ulTris, fp);
	fclose(fp);
	if (got != ulTris)
		return Fail("%s: truncated", argv[1]);
	RChannel<RTexture> chan(RChannel_Array);
	InitChannel(chan, 1, 1);
	chan.SetItem(0, &tex);
	return SaveChannel(chan, argv[0]);
	}
