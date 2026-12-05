{
  description = "Tine — a fast, local, Logseq-compatible outliner (Tauri 2 + SolidJS + Rust)";

  # FlakeHub's tarball endpoint (no GitHub API rate limit) tracking the latest
  # nixpkgs release — the same input the other dev-shell flakes here use.
  inputs.nixpkgs.url = "https://flakehub.com/f/NixOS/nixpkgs/0.1";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in
    {
      devShells = forAllSystems (
        pkgs:
        let
          inherit (pkgs) lib stdenv;

          # WebKitGTK 4.1 / GTK3 stack, desktop integration, spell-check and
          # audio: everything the Linux Tauri build links against (Tauri's
          # Debian "libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev
          # librsvg2-dev libssl-dev …" list, expressed as nixpkgs attributes).
          linuxDeps = lib.optionals stdenv.hostPlatform.isLinux (with pkgs; [
            webkitgtk_4_1
            gtk3
            libsoup_3
            librsvg
            libxkbcommon
            wayland
            libX11
            cairo
            pango
            gdk-pixbuf
            glib-networking
            gsettings-desktop-schemas
            libayatana-appindicator
            xdotool
            xdg-utils
            enchant_2
            hunspell
            alsa-lib
          ]);

          # GStreamer plugins WebKitGTK's media backend needs (appsink plus the
          # VP9/AV1/H.264/AAC decoders). A locally-built, unwrapped binary does
          # not inherit the plugin search path nixpkgs normally wires up, so a
          # video element builds no pipeline and renders black.
          gstPlugins = lib.optionals stdenv.hostPlatform.isLinux (with pkgs.gst_all_1; [
            # `gstreamer`'s DEFAULT output is `bin`; the core-elements plugin
            # (queue, multiqueue, concat, …) lives in its `out` output.
            gstreamer.out
            gst-plugins-base
            gst-plugins-good
            gst-plugins-bad
            gst-plugins-ugly
            gst-libav
          ]);
        in
        {
          default = pkgs.mkShell {
            packages =
              with pkgs;
              [
                # Rust toolchain
                rustc
                cargo
                clippy
                rustfmt
                rust-analyzer
                # Node.js (>= 22.13) — the frontend build and the Tauri CLI
                nodejs
                # Native build tooling (libgit2 is built from vendored sources;
                # ring needs a C compiler + perl)
                pkg-config
                cmake
                gcc
                binutils
                perl
                git
                # Network / TLS / compression (git2, reqwest, flate2)
                openssl
                curl
                zlib
                # WebAssembly: the frontend parser (build:wasm) and the pinned
                # PDF/JPX decoder (build-pdfjs-openjpeg.mjs)
                wasm-pack
                wasm-bindgen-cli
                binaryen
                emscripten
              ]
              ++ linuxDeps;

            shellHook = ''
              # scripts/build-pdfjs-openjpeg.mjs drives Emscripten straight from
              # PATH instead of requiring an EMSDK checkout.
              export TINE_PDFJS_EMCC=emcc

              # GIO discovers its TLS backend (glib-networking's GnuTLS module)
              # through GIO_EXTRA_MODULES. nixpkgs does not export it for a bare
              # shell, so WebKitGTK falls back to the "dummy" TLS backend and
              # every https:// load fails — blank YouTube embeds, broken remote
              # images, no network in the webview. Point GIO at the module.
              export GIO_EXTRA_MODULES="${pkgs.glib-networking}/lib/gio/modules''${GIO_EXTRA_MODULES:+:$GIO_EXTRA_MODULES}"

              # WebKitGTK's media backend discovers its GStreamer plugins via
              # GST_PLUGIN_SYSTEM_PATH_1_0. Without it the video element has no
              # appsink/decoders and plays nothing (a black frame).
              export GST_PLUGIN_SYSTEM_PATH_1_0="${pkgs.lib.makeSearchPath "lib/gstreamer-1.0" gstPlugins}''${GST_PLUGIN_SYSTEM_PATH_1_0:+:$GST_PLUGIN_SYSTEM_PATH_1_0}"
            '';
          };
        }
      );

      # A reproducible source build for packagers (see nix/tine.nix). The
      # released AppImage cannot reach the host's TLS module or GStreamer
      # plugins, because its AppRun overwrites GIO_EXTRA_MODULES and
      # GST_PLUGIN_SYSTEM_PATH_1_0; a source build links the system stack.
      packages = forAllSystems (
        pkgs:
        let
          tine = pkgs.callPackage ./nix/tine.nix { };
        in
        {
          inherit tine;
          default = tine;
        }
      );
    };
}
