# Reproducible build of Tine from source, for packagers (the flake's
# `packages.default`). The released AppImage cannot be used on NixOS for media:
# its AppRun overwrites GIO_EXTRA_MODULES and GST_PLUGIN_SYSTEM_PATH_1_0, so the
# webview can never see the host's TLS module or GStreamer plugins, and its
# bundled GStreamer ships no plugins. A source build links the system stack.
#
# Two things a plain `cargo build` does not do:
#   * `--features custom-protocol` is REQUIRED. Without it the webview loads
#     build.devUrl (http://localhost:5181) instead of the embedded frontend and
#     the window stays blank, with only its title from the backend.
#   * The frontend must be built before cargo, because `generate_context!`
#     embeds `../dist` at compile time.
#
# The frontend build needs no network: the JPX decoder is compiled from
# vendored sources with Emscripten, and the lsdoc wasm is checked in.
{
  lib,
  stdenv,
  rustPlatform,
  fetchNpmDeps,
  pkg-config,
  cmake,
  perl,
  nodejs,
  npmHooks,
  emscripten,
  wrapGAppsHook3,
  makeWrapper,
  libgit2,
  openssl,
  sqlite,
  git,
  webkitgtk_4_1,
  gtk3,
  libsoup_3,
  librsvg,
  libxkbcommon,
  libX11,
  libayatana-appindicator,
  gsettings-desktop-schemas,
  glib-networking,
  alsa-lib,
  gst_all_1,
  version ? (lib.importJSON ../src-tauri/tauri.conf.json).version,
}:

let
  # GStreamer plugins WebKitGTK's media backend discovers through
  # GST_PLUGIN_SYSTEM_PATH_1_0 (the setup hook of these packages sets it, and
  # wrapGAppsHook3 runs that hook). Without them a <video> element builds no
  # pipeline: a YouTube embed stays black.
  gstPlugins = with gst_all_1; [
    # `gstreamer`'s DEFAULT output is `bin`; the core-elements plugin lives in
    # its `out` output.
    gstreamer.out
    gst-plugins-base
    gst-plugins-good
    gst-plugins-bad
    gst-plugins-ugly
    gst-libav
  ];

  # Emscripten drives the vendored JPX decoder straight from PATH.
  npmDeps = fetchNpmDeps {
    name = "tine-${version}-npm-deps";
    src = ../.;
    hash = "sha256-LhRtpv8ZDXbsbUhDh6PqgUDy3VFaBa9OdcWLx0yL580=";
  };
in
rustPlatform.buildRustPackage {
  pname = "tine";
  inherit version;
  src = ../.;

  cargoLock = {
    lockFile = ../Cargo.lock;
    # lsdoc (the parser crate) is a git dependency; importCargoLock needs its
    # vendored source hash explicitly.
    outputHashes = {
      "lsdoc-0.5.11" = "sha256-/inGbs4Jd25wE9to2bz04t8hc4JHUDmQmdO5q4DL5wQ=";
    };
  };
  # The feature that makes the embedded frontend load at all.
  cargoBuildFlags = [
    "--features"
    "custom-protocol"
  ];

  nativeBuildInputs = [
    pkg-config
    cmake
    perl
    nodejs
    # The frontend build stamps a revision.
    git
    npmHooks.npmConfigHook
    emscripten
    wrapGAppsHook3
    makeWrapper
  ];

  buildInputs = [
    # nixpkgs' buildRustPackage sets LIBGIT2_NO_VENDOR=1, so libgit2-sys links
    # the system library instead of its bundled copy.
    libgit2
    openssl
    # tine-sync links sqlite3 (libsqlite3-sys without its bundled feature).
    sqlite
    webkitgtk_4_1
    gtk3
    libsoup_3
    librsvg
    libxkbcommon
    libX11
    libayatana-appindicator
    gsettings-desktop-schemas
    glib-networking
    alsa-lib
  ]
  ++ gstPlugins;

  inherit npmDeps;

  # generate_context! embeds ../dist, so the frontend has to exist first.
  preBuild = ''
    export TINE_PDFJS_EMCC=emcc
    npm run build
  '';

  # cargoInstallHook installs every workspace binary — the app, the sync server,
  # and the two tine-store inspection tools (`export-block-raws`, `tine-check`,
  # auto-discovered from crates/tine-store/src/bin), which do not belong in a
  # desktop package. The desktop entry and icons are added here. Every branch
  # must succeed: a hook whose last command fails aborts the phase with no
  # message, so the icon test is an `if`, never a `[ -f ] &&` chain.
  postInstall = ''
    # Before wrapGAppsHook3 runs in postFixup, so these are never wrapped.
    rm -f $out/bin/export-block-raws $out/bin/tine-check
    install -Dm 644 src-tauri/tine.desktop $out/share/applications/tine.desktop
    sed -i -E \
      -e "s|^Name=.*|Name=Tine|" \
      -e "s|^Exec=.*|Exec=$out/bin/tine %U|" \
      -e "s|^Icon=.*|Icon=tine|" \
      $out/share/applications/tine.desktop
    # The icon set ships 32x32, 128x128 and 128x128@2x (no 256x256).
    installIcon() {
      if [ -f "$1" ]; then
        install -Dm 644 "$1" "$out/share/icons/hicolor/$2/apps/tine.png"
      fi
    }
    installIcon src-tauri/icons/32x32.png 32x32
    installIcon src-tauri/icons/128x128.png 128x128
    installIcon src-tauri/icons/128x128@2x.png 256x256
  '';

  # A source build links the system WebKitGTK/GStreamer, so the wrapper must
  # carry their module and plugin paths. wrapGAppsHook3 sets GIO_EXTRA_MODULES
  # (glib-networking's TLS module) and the GStreamer setup hook sets
  # GST_PLUGIN_SYSTEM_PATH_1_0; both are needed by the webview at runtime.
  preFixup = ''
    gappsWrapperArgs+=(--prefix PATH : ${lib.makeBinPath [ nodejs ]})
  '';

  doCheck = false;

  meta = {
    description = "A fast, local, Logseq-compatible outliner";
    homepage = "https://tine.page/";
    license = lib.licenses.agpl3Plus;
    mainProgram = "tine";
    platforms = lib.platforms.linux;
  };
}
