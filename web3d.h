// Psycho: 3D view support (browser build only). See web3d.cpp.
#ifndef WEB3D_H
#define WEB3D_H

#ifdef __EMSCRIPTEN__
#include <stdint.h>
class CHood;
class CSprite3;
class RTransform;
class CSprite2;

bool rspWeb3DEnabled(void);
void rspWeb3DBeginScene(CHood* phood, int16_t sX, int16_t sY, int16_t sW, int16_t sH, int16_t sDstX, int16_t sDstY);
bool rspWeb3DAim(double* pdX, double* pdY, double* pdZ);
void rspWeb3DBeginDead(bool bDead);
void rspWeb3DNoteSprite(CSprite2* ps2, int16_t sDstX, int16_t sDstY);
void rspWeb3DNoteShot(int16_t sX, int16_t sY, int16_t sZ, int16_t sX2, int16_t sY2, int16_t sZ2);
void rspWeb3DNoteModel(CSprite3* ps3, RTransform* ptrans, double dScale);
#endif

#endif
