////////////////////////////////////////////////////////////////////////////////
// forge realm <out.rlm> <spec.txt>
//
// Builds a realm (level) with the engine's own classes and saves it with
// CRealm::Save().  The spec is a text file of commands, one per line, written
// by tools/forge/realms.py.  Coordinates are realm units (x, z on the ground).
//
//   hood <basename> <scale3d>
//   navnet <name>
//   bouy <key> <x> <z>
//   link <key1> <key2>              (links both ways)
//   dude <x> <z> <rot>
//   person <type> <x> <z> <rot> <logicfile> <weapon class id>
//   powerup <x> <z> <stockpile type> <amount>
//   barrel <x> <z>
//   goal <kills> <percent>
//
// persons: dump the engine's person table for the model generator.
////////////////////////////////////////////////////////////////////////////////

#include <map>
#include <string>
#include <vector>

#include "forge.h"

// The forge sets up objects field by field the way the editor would after
// its dialogs, so it needs access to their members.
#define protected public
#define private public
#include "realm.h"
#include "hood.h"
#include "dude.h"
#include "person.h"
#include "navnet.h"
#include "bouy.h"
#include "barrel.h"
#include "PowerUp.h"
#include "personatorium.h"
#undef protected
#undef private

namespace
	{
	template <class T>
	T* Make(CRealm* prealm, CThing::ClassIDType id)
		{
		CThing* pthing = NULL;
		if (CThing::ConstructWithID(id, prealm, &pthing) != 0 || pthing == NULL)
			{
			Fail("could not construct thing class %d", (int)id);
			exit(1);
			}
		return (T*)pthing;
		}
	}

int CmdRealm(int argc, char** argv)
	{
	if (argc < 2)
		return Fail("usage: realm <out.rlm> <spec.txt>");
	FILE* fp = fopen(argv[1], "rt");
	if (fp == NULL)
		return Fail("can't read %s", argv[1]);

	CRealm* prealm = new CRealm;
	CNavigationNet* pnav = NULL;
	std::map<int, CBouy*> bouys;
	char acLine[512];
	int iLine = 0;
	while (fgets(acLine, sizeof(acLine), fp))
		{
		iLine++;
		char acCmd[32] = {0};
		if (sscanf(acLine, "%31s", acCmd) != 1 || acCmd[0] == '#')
			continue;
		const char* pszArgs = acLine + strlen(acCmd);
		if (strcmp(acCmd, "hood") == 0)
			{
			char acName[64];
			double dScale = 1.0;
			sscanf(pszArgs, "%63s %lf", acName, &dScale);
			CHood* phood = Make<CHood>(prealm, CThing::CHoodID);
			strcpy(phood->m_acBaseName, acName);
			phood->m_dScale3d = dScale;
			}
		else if (strcmp(acCmd, "navnet") == 0)
			{
			char acName[64] = "Main";
			sscanf(pszArgs, "%63s", acName);
			pnav = Make<CNavigationNet>(prealm, CThing::CNavigationNetID);
			pnav->m_rstrNetName = acName;
			pnav->m_dX = pnav->m_dY = pnav->m_dZ = 0;
			prealm->m_pCurrentNavNet = pnav;
			}
		else if (strcmp(acCmd, "bouy") == 0)
			{
			int iKey; double dX, dZ;
			sscanf(pszArgs, "%d %lf %lf", &iKey, &dX, &dZ);
			if (pnav == NULL)
				return Fail("line %d: bouy before navnet", iLine);
			CBouy* pbouy = Make<CBouy>(prealm, CThing::CBouyID);
			pbouy->m_dX = dX; pbouy->m_dY = 0; pbouy->m_dZ = dZ;
			pbouy->m_pParentNavNet = pnav;
			pbouy->m_ucID = pnav->AddBouy(pbouy);
			bouys[iKey] = pbouy;
			}
		else if (strcmp(acCmd, "link") == 0)
			{
			int a, b;
			sscanf(pszArgs, "%d %d", &a, &b);
			if (!bouys.count(a) || !bouys.count(b))
				return Fail("line %d: unknown bouy", iLine);
			bouys[a]->AddLink(bouys[b]);
			bouys[b]->AddLink(bouys[a]);
			}
		else if (strcmp(acCmd, "dude") == 0)
			{
			double dX, dZ, dRot;
			sscanf(pszArgs, "%lf %lf %lf", &dX, &dZ, &dRot);
			CDude* pdude = Make<CDude>(prealm, CThing::CDudeID);
			pdude->m_dX = dX; pdude->m_dY = 0; pdude->m_dZ = dZ; pdude->m_dRot = dRot;
			}
		else if (strcmp(acCmd, "person") == 0)
			{
			int iType, iWeapon;
			double dX, dZ, dRot;
			char acLogic[256];
			sscanf(pszArgs, "%d %lf %lf %lf %255s %d", &iType, &dX, &dZ, &dRot, acLogic, &iWeapon);
			if (pnav == NULL)
				return Fail("line %d: person before navnet", iLine);
			CPerson* pperson = Make<CPerson>(prealm, CThing::CPersonID);
			pperson->m_dX = dX; pperson->m_dY = 0; pperson->m_dZ = dZ; pperson->m_dRot = dRot;
			pperson->m_ePersonType = (Personatorium::Index)iType;
			pperson->m_eWeaponType = (CThing::ClassIDType)iWeapon;
			pperson->m_rstrLogicFile = acLogic;
			pperson->m_pNavNet = pnav;
			pperson->m_u16NavNetID = pnav->GetInstanceID();
			}
		else if (strcmp(acCmd, "barrel") == 0)
			{
			double dX, dZ;
			sscanf(pszArgs, "%lf %lf", &dX, &dZ);
			CBarrel* pbarrel = Make<CBarrel>(prealm, CThing::CBarrelID);
			pbarrel->m_dX = dX; pbarrel->m_dY = 0; pbarrel->m_dZ = dZ;
			}
		else if (strcmp(acCmd, "powerup") == 0)
			{
			double dX, dZ;
			int iType, iAmount;
			sscanf(pszArgs, "%lf %lf %d %d", &dX, &dZ, &iType, &iAmount);
			CPowerUp* pup = Make<CPowerUp>(prealm, CThing::CPowerUpID);
			pup->m_dX = dX; pup->m_dY = 0; pup->m_dZ = dZ;
			pup->m_stockpile.Zero();
			pup->m_stockpile.GetItem(iType) = (int16_t)iAmount;
			}
		else if (strcmp(acCmd, "goal") == 0)
			{
			int iKills = 0;
			double dPercent = 0;
			sscanf(pszArgs, "%d %lf", &iKills, &dPercent);
			prealm->m_sKillsGoal = (int16_t)iKills;
			prealm->m_dKillsPercentGoal = dPercent;
			}
		else
			return Fail("line %d: unknown command %s", iLine, acCmd);
		}
	fclose(fp);

	RFile file;
	if (!OpenOut(&file, argv[0]))
		return Fail("can't write %s", argv[0]);
	int16_t sRes = prealm->Save(&file);
	file.Close();
	return sRes ? Fail("realm save failed") : 0;
	}

////////////////////////////////////////////////////////////////////////////////
// persons: dump the engine's person table (one line per person type) so the
// model generator knows which animation resources each type loads.
//   index|description|base|texture scheme|object|hand|event|lifestyle
////////////////////////////////////////////////////////////////////////////////
int CmdPersons(int argc, char** argv)
	{
	for (int i = 0; i < Personatorium::NumPersons; i++)
		{
		const Personatorium& p = g_apersons[i];
		printf("%d|%s|%s|%d|%s|%s|%s|%d\n", i,
			p.pszDescription ? p.pszDescription : "",
			p.Anim.pszBaseName ? p.Anim.pszBaseName : "",
			(int)p.Anim.sTextureScheme,
			p.Anim.pszObjectName ? p.Anim.pszObjectName : "",
			p.Anim.pszHandName ? p.Anim.pszHandName : "",
			p.Anim.pszEventName ? p.Anim.pszEventName : "",
			(int)p.eLifestyle);
		}
	return 0;
	}
