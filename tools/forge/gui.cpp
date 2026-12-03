////////////////////////////////////////////////////////////////////////////////
// forge gui <out.gui> <spec.txt> <font.fnt>
//
// Builds a GUI tree (menu sliders, check boxes, edit fields) with the
// engine's GUI classes and saves it the way the engine loads .gui files.
// Spec lines:
//   colors <text> <back> <border> <shadow> <highlight> <edge>   (palette indices)
//   font <cell height>
//   item <depth> <type> <x> <y> <w> <h> [key=value ...]
// depth 0 is the root, 1 its children, 2 their children...  Types: item,
// txt, edit, scrollbar, multibtn.  Keys: id, text, min, max, border,
// maxtext, orient (h|v), states (comma separated images: feedback,state1..).
////////////////////////////////////////////////////////////////////////////////

#include <string>
#include <vector>

#include "forge.h"
#include "ORANGE/GUI/guiItem.h"
#include "ORANGE/GUI/txt.h"
#include "ORANGE/GUI/edit.h"
#include "ORANGE/GUI/scrollbar.h"
#include "ORANGE/GUI/MultiBtn.h"

namespace
	{
	struct Colors { U32 text, back, border, shadow, hi, edge; };

	std::string Arg(const std::vector<std::string>& kv, const char* key, const char* def)
		{
		std::string k = std::string(key) + "=";
		for (const std::string& s : kv)
			if (s.compare(0, k.size(), k) == 0)
				{
				std::string v = s.substr(k.size());
				if (k == "text=")
					for (char& c : v) if (c == '_') c = ' ';
				return v;
				}
		return def;
		}
	}

int CmdGui(int argc, char** argv)
	{
	if (argc < 3)
		return Fail("usage: gui <out.gui> <spec.txt> <font.fnt>");
	static RFont font;
	RFile ffile;
	if (!OpenIn(&ffile, argv[2]) || font.Load(&ffile) != 0)
		return Fail("can't load font %s", argv[2]);
	ffile.Close();
	int16_t sCell = 19;
	RGuiItem::ms_print.SetFont(sCell, &font);

	FILE* fp = fopen(argv[1], "rt");
	if (fp == NULL)
		return Fail("can't read %s", argv[1]);
	Colors col = { 1, 0, 1, 1, 1, 1 };
	std::vector<RGuiItem*> stack;	// stack[d] = last item at depth d
	RGuiItem* proot = NULL;
	char acLine[1024];
	while (fgets(acLine, sizeof(acLine), fp))
		{
		std::vector<std::string> tok;
		for (char* p = strtok(acLine, " \t\r\n"); p; p = strtok(NULL, " \t\r\n"))
			tok.push_back(p);
		if (tok.empty() || tok[0][0] == '#')
			continue;
		if (tok[0] == "colors" && tok.size() >= 7)
			{
			col.text = atoi(tok[1].c_str()); col.back = atoi(tok[2].c_str());
			col.border = atoi(tok[3].c_str()); col.shadow = atoi(tok[4].c_str());
			col.hi = atoi(tok[5].c_str()); col.edge = atoi(tok[6].c_str());
			continue;
			}
		if (tok[0] == "font" && tok.size() >= 2)
			{
			sCell = (int16_t)atoi(tok[1].c_str());
			RGuiItem::ms_print.SetFont(sCell, &font);
			continue;
			}
		if (tok[0] != "item" || tok.size() < 7)
			return Fail("bad spec line: %s", tok[0].c_str());
		size_t depth = atoi(tok[1].c_str());
		const std::string& type = tok[2];
		int16_t x = atoi(tok[3].c_str()), y = atoi(tok[4].c_str());
		int16_t w = atoi(tok[5].c_str()), h = atoi(tok[6].c_str());
		std::vector<std::string> kv(tok.begin() + 7, tok.end());

		RGuiItem* pgui = NULL;
		if (type == "item") pgui = new RGuiItem;
		else if (type == "txt") pgui = new RTxt;
		else if (type == "edit") pgui = new REdit;
		else if (type == "scrollbar") pgui = new RScrollBar;
		else if (type == "multibtn") pgui = new RMultiBtn;
		else return Fail("unknown gui type %s", type.c_str());

		pgui->m_u32TextColor = col.text;
		pgui->m_u32BackColor = col.back;
		pgui->m_u32BorderColor = col.border;
		pgui->m_u32BorderShadowColor = col.shadow;
		pgui->m_u32BorderHighlightColor = col.hi;
		pgui->m_u32BorderEdgeColor = col.edge;
		pgui->m_sFontCellHeight = sCell;
		pgui->m_sBorderThickness = (int16_t)atoi(Arg(kv, "border", "2").c_str());
		pgui->m_lId = atol(Arg(kv, "id", "0").c_str());
		pgui->SetText("%s", Arg(kv, "text", "").c_str());
		pgui->m_justification = RGuiItem::Centered;

		if (type == "edit")
			{
			REdit* pedit = (REdit*)pgui;
			pedit->m_sMaxText = (int16_t)atoi(Arg(kv, "maxtext", "32").c_str());
			pedit->m_u32CaretColor = col.text;
			pgui->m_justification = RGuiItem::Left;
			}
		if (type == "scrollbar")
			{
			RScrollBar* psb = (RScrollBar*)pgui;
			psb->m_oOrientation = Arg(kv, "orient", "h") == "v" ? RScrollBar::Vertical : RScrollBar::Horizontal;
			}
		if (type == "multibtn")
			{
			RMultiBtn* pmb = (RMultiBtn*)pgui;
			std::string states = Arg(kv, "states", "");
			std::vector<std::string> imgs;
			size_t s = 0;
			while (s <= states.size() && !states.empty())
				{
				size_t e = states.find(',', s);
				imgs.push_back(states.substr(s, e == std::string::npos ? std::string::npos : e - s));
				if (e == std::string::npos) break;
				s = e + 1;
				}
			if (imgs.size() < 2)
				return Fail("multibtn needs states=<feedback>,<state1>,...");
			pmb->SetNumStates((int16_t)(imgs.size() - 1));
			for (size_t i = 0; i < imgs.size(); i++)
				{
				RImage* pim = new RImage;
				if (LoadBmp(pim, imgs[i].c_str()))
					return 1;
				pim->DestroyPalette();
				pmb->SetState(pim, (int16_t)i);
				}
			pmb->m_sState = 1;
			}

		if (pgui->Create(x, y, w, h, 8) != 0)
			return Fail("Create failed for %s", type.c_str());
		if (type == "scrollbar")
			((RScrollBar*)pgui)->SetRange(atol(Arg(kv, "min", "0").c_str()), atol(Arg(kv, "max", "100").c_str()));

		if (depth == 0)
			{
			if (proot != NULL)
				return Fail("only one root item allowed");
			proot = pgui;
			}
		else
			{
			if (stack.size() < depth)
				return Fail("item at depth %d has no parent", (int)depth);
			pgui->SetParent(stack[depth - 1]);
			}
		stack.resize(depth + 1);
		stack[depth] = pgui;
		}
	fclose(fp);
	if (proot == NULL)
		return Fail("no root item");
	proot->Compose();

	RFile file;
	if (!OpenOut(&file, argv[0]))
		return Fail("can't write %s", argv[0]);
	int16_t sRes = proot->Save(&file);
	file.Close();
	return sRes ? Fail("gui save failed") : 0;
	}
