# Psycho: build the WebAssembly version and serve it as a static site.
# Used by the Coolify deployment of psycho.kriogenx.com.

FROM emscripten/emsdk:7.0.1 AS build
WORKDIR /src
# Fetch and build Emscripten's SDL2 port once, before the parallel make.
RUN embuilder build sdl2
COPY . .
RUN make EMSCRIPTEN=1 -j"$(nproc)" \
 && mkdir -p /out \
 && cp bin-web/psycho.html /out/index.html \
 && cp bin-web/psycho.js bin-web/psycho.wasm bin-web/touch.js /out/ \
 && if [ -f bin-web/psycho.data ]; then cp bin-web/psycho.data /out/; fi

FROM nginx:1.27-alpine
# njs handles the login form post (web/auth.js).
RUN sed -i '1i load_module modules/ngx_http_js_module.so;' /etc/nginx/nginx.conf
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY web/auth.js /etc/nginx/njs/auth.js
COPY web/login.html /usr/share/nginx/html/login.html
COPY web/entrypoint.d/ /docker-entrypoint.d/
COPY --from=build /out/ /usr/share/nginx/html/
EXPOSE 80
