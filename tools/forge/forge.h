// Psycho asset forge: shared declarations.
#ifndef PSYCHO_FORGE_H
#define PSYCHO_FORGE_H

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "RSPiX.h"
#include "WishPiX/Spry/spry.h"
#include "ORANGE/MultiGrid/MultiGrid.h"
#include "ORANGE/color/colormatch.h"
#include "ORANGE/Channel/channel.h"
#include "GREEN/3D/types3d.h"

int Fail(const char* pszFmt, ...);
bool OpenOut(RFile* pfile, const char* pszPath);
bool OpenIn(RFile* pfile, const char* pszPath);
int LoadBmp(RImage* pim, const char* pszPath);

int CmdAnim(int argc, char** argv);
int CmdRealm(int argc, char** argv);
int CmdTex(int argc, char** argv);
int CmdGui(int argc, char** argv);
int CmdPersons(int argc, char** argv);

#endif
