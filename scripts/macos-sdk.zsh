# Sourced by build.sh and test.sh to choose the macOS SDK for Swift builds.

# Succeeds when SwiftUI in the SDK expands @State with a compiler plugin that the Swift toolchain lacks.
# Command Line Tools 27.2 ship such an SDK without the SwiftUIMacros plugin that Xcode includes.
kliprun_sdk_lacks_state_plugin() {
  local sdk=$1 module arg dir
  local -a interfaces args
  interfaces=("$sdk"/System/Library/Frameworks/SwiftUICore.framework/Modules/SwiftUICore.swiftmodule/*-apple-macos.swiftinterface(N))
  (( $#interfaces )) || return 1
  module="$(grep -ho -m1 'module: "[A-Za-z_]*", type: "StateMacro"' "$interfaces[1]" | cut -d'"' -f2)"
  [[ -n $module ]] || return 1
  # The exact frontend arguments list every directory the compiler searches for plugins.
  args=("${(@Q)${(z)"$(xcrun swiftc -### -typecheck -sdk "$sdk" probe.swift 2>/dev/null)"}}")
  for (( arg = 1; arg < $#args; arg++ )); do
    case $args[arg] in
      -plugin-path|-external-plugin-path)
        dir=${args[arg + 1]%%#*}
        [[ -e $dir/lib$module.dylib ]] && return 1 ;;
      -load-plugin-library)
        [[ ${args[arg + 1]:t} == lib$module.dylib ]] && return 1 ;;
    esac
  done
  return 0
}

# Prints the SDK path. KLIPRUN_MACOS_SDK wins; otherwise prefer the SDK for the running macOS,
# then the default SDK, then older installed SDKs, skipping any this toolchain cannot compile SwiftUI with.
kliprun_macos_sdk() {
  if [[ -n ${KLIPRUN_MACOS_SDK:-} ]]; then print -r -- "$KLIPRUN_MACOS_SDK"; return; fi
  local default_sdk sdk_dir host_sdk candidate
  local -aU candidates
  default_sdk="$(xcrun --sdk macosx --show-sdk-path)"
  sdk_dir=${default_sdk:h}
  host_sdk="$sdk_dir/MacOSX$(sw_vers -productVersion | cut -d. -f1).sdk"
  [[ -d $host_sdk ]] && candidates+=("${host_sdk:A}")
  candidates+=("${default_sdk:A}" "$sdk_dir"/MacOSX[0-9]*.sdk(N/nOn:A))
  for candidate in $candidates; do
    kliprun_sdk_lacks_state_plugin "$candidate" && continue
    if [[ $candidate != $candidates[1] ]]; then
      print -ru2 -- "Using ${candidate:t}: SwiftUI in ${candidates[1]:t} needs the SwiftUIMacros compiler plugin, which this Swift toolchain lacks. Install Xcode or set KLIPRUN_MACOS_SDK to choose an SDK."
    fi
    print -r -- "$candidate"
    return
  done
  print -r -- "$candidates[1]"
}
