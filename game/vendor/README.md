# Vendored three.js add-ons

From three.js r170 (`examples/jsm`, MIT licence, see LICENSE-three.txt), to
match `web/three.module.min.js`. Imports of `three` resolve through the page's
import map.

Local change: `postprocessing/GTAOPass.js` also hides objects whose
`userData.noAO` is set while it draws depth and normals (alpha-tested leaf
cards would otherwise shade as solid squares).
