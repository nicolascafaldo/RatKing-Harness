#!/usr/bin/env bash
# ==============================================================================
# Llamero — Fedora 45 Build & llama.cpp Backend Setup Script
# ==============================================================================
# Automatically detects your GPU hardware and active drivers on Fedora 45
# (NVIDIA CUDA, Hardware Vulkan [AMD Mesa RADV / Intel Mesa ANV / NVIDIA],
# headless AMD ROCm HIP, Intel SYCL, or CPU + OpenBLAS), cleanly removes any
# previous llama.cpp/Llamero binaries, backend libs, services, and desktop
# entries so nothing clashes on reinstall, compiles llama.cpp (llama-server &
# llama-cli), builds Llamero, configures .env & models/, and optionally installs
# a systemd user daemon and GNOME/KDE desktop launcher.
#
# Usage:
#   chmod +x setup-fedora45.sh
#   ./setup-fedora45.sh [options]
#
# Options:
#   --backend <auto|cuda|rocm|vulkan|sycl|cpu>
#                                          Force a compute backend (default: auto)
#   --rocm                                 Shortcut for --backend rocm (forces ROCm/HIP)
#   --vulkan                               Shortcut for --backend vulkan
#   --cuda                                 Shortcut for --backend cuda
#   --cpu                                  Shortcut for --backend cpu
#   --rocm-path <path>                     Path to a custom ROCm stack (e.g. /opt/rocm-5.7);
#                                          skips Fedora ROCm DNF packages & links via RPATH
#   --rocm-arch <gfx>                      Explicit AMDGPU target(s), e.g. gfx900 or "gfx900;gfx1100"
#   --detect-only                          Print detected GPUs/drivers/backend and exit
#   --skip-llama                           Skip removing/cloning/compiling llama.cpp
#   --purge-state                          Also wipe .llamad/ sessions & regenerate .env (keeps ./models)
#   --models-dir <path>                    Directory for GGUF models (default: ./models)
#   --llama-dir <path>                     Source checkout dir for llama.cpp (default: ~/.local/src/llama.cpp)
#   --prefix <path>                        Install prefix for binaries (default: ~/.local)
#   -h, --help                             Show this help message
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "${SCRIPT_DIR}/package.json" || -f "${SCRIPT_DIR}/server.mjs" ]]; then
  APP_DIR="${SCRIPT_DIR}"
elif [[ -f "${SCRIPT_DIR}/../package.json" || -f "${SCRIPT_DIR}/../server.mjs" ]]; then
  APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
else
  APP_DIR="${SCRIPT_DIR}"
fi
BACKEND="auto"
CUSTOM_ROCM_PATH="${ROCM_PATH:-}"
CUSTOM_ROCM_ARCH=""
DETECT_ONLY=0
WITH_ELECTRON=1
WITH_DESKTOP_ENTRY=1
WITH_SYSTEMD=0
SKIP_LLAMA=0
PURGE_STATE=0
MODELS_DIR="${APP_DIR}/models"
LLAMA_SRC_DIR="${HOME}/.local/src/llama.cpp"
INSTALL_PREFIX="${HOME}/.local"
PORT="3000"
HOST="127.0.0.1"

# Styling helpers
RED='\033[0;31m'
BLUE='\033[0;34m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
RESET='\033[0m'

log_step()  { printf "\n${BOLD}${BLUE}==>${RESET} ${BOLD}%s${RESET}\n" "$1"; }
log_ok()    { printf "${GREEN}[OK]${RESET} %s\n" "$1"; }
log_info()  { printf "${CYAN}[INFO]${RESET} %s\n" "$1"; }
log_warn()  { printf "${YELLOW}[WARN]${RESET} %s\n" "$1"; }
log_err()   { printf "${RED}[ERROR]${RESET} %s\n" "$1" >&2; }

usage() {
  sed -n '/^# Usage:/,/^# ====/p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backend)
      BACKEND="${2:-auto}"
      shift 2
      ;;
    --rocm)
      BACKEND="rocm"
      shift
      ;;
    --vulkan)
      BACKEND="vulkan"
      shift
      ;;
    --cuda)
      BACKEND="cuda"
      shift
      ;;
    --cpu)
      BACKEND="cpu"
      shift
      ;;
    --rocm-path)
      CUSTOM_ROCM_PATH="$2"
      shift 2
      ;;
    --rocm-arch)
      CUSTOM_ROCM_ARCH="$2"
      shift 2
      ;;
    --detect-only)
      DETECT_ONLY=1
      shift
      ;;
    --with-electron)
      WITH_ELECTRON=1
      WITH_DESKTOP_ENTRY=1
      shift
      ;;
    --with-systemd)
      WITH_SYSTEMD=1
      shift
      ;;
    --with-desktop-entry)
      WITH_DESKTOP_ENTRY=1
      shift
      ;;
    --skip-llama)
      SKIP_LLAMA=1
      shift
      ;;
    --purge-state)
      PURGE_STATE=1
      shift
      ;;
    --models-dir)
      MODELS_DIR="$2"
      shift 2
      ;;
    --llama-dir)
      LLAMA_SRC_DIR="$2"
      shift 2
      ;;
    --prefix)
      INSTALL_PREFIX="$2"
      shift 2
      ;;
    --port)
      PORT="$2"
      shift 2
      ;;
    -h|--help)
      usage
      ;;
    *)
      log_err "Unknown option: $1"
      usage
      ;;
  esac
done

case "${BACKEND}" in
  auto|cuda|rocm|vulkan|sycl|cpu) ;;
  *)
    log_err "Invalid --backend '${BACKEND}'. Expected one of: auto, cuda, rocm, vulkan, sycl, cpu."
    exit 1
    ;;
esac

# Normalize paths (strip trailing slashes)
CUSTOM_ROCM_PATH="${CUSTOM_ROCM_PATH%/}"
INSTALL_PREFIX="${INSTALL_PREFIX%/}"
LLAMA_SRC_DIR="${LLAMA_SRC_DIR%/}"
MODELS_DIR="${MODELS_DIR%/}"

# ------------------------------------------------------------------------------
# 1. Verify OS (Fedora 45) & Probe GPU Hardware / Active Drivers
# ------------------------------------------------------------------------------
log_step "Checking Fedora environment & probing GPU hardware / drivers"

if [[ -f /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
  echo "Detected OS: ${PRETTY_NAME:-unknown}"
  if [[ "${ID:-}" != "fedora" ]]; then
    log_warn "This script is tailored for Fedora 45 (DNF5). Continuing anyway..."
  elif [[ "${VERSION_ID:-}" != "45" ]]; then
    log_warn "Detected Fedora ${VERSION_ID:-unknown} (script targets Fedora 45). Package names should remain compatible."
  fi
fi

DNF_BIN="dnf"
if command -v dnf5 >/dev/null 2>&1; then
  DNF_BIN="dnf5"
fi

# Hardware & driver discovery state
GPU_LINES=""
HAS_NVIDIA_HW=0
HAS_NVIDIA_DRIVER=0
NVIDIA_NVCC_BIN=""
CUDA_REPO_AVAILABLE=0

HAS_AMD_HW=0
HAS_KFD=0
HIPCC_BIN=""
ROCM_ROOT_DETECTED=""
ROCM_GFX_TARGETS=""
ROCM_ARCH_SUPPORTED=0
ROCM_SUPPORT_NOTE=""
USING_CUSTOM_ROCM=0

HAS_INTEL_HW=0
HAS_ONEAPI_SYCL=0

HAS_HW_VULKAN_ICD=0
VULKAN_SUMMARY=""
HAS_DRM_RENDER=0

INSTALL_CUDA_TOOLKIT_PKG=0

check_rocm_arch_support() {
  local targets="$1"
  if [[ -z "${targets}" ]]; then
    ROCM_ARCH_SUPPORTED=0
    ROCM_SUPPORT_NOTE="no concrete gfx target reported by rocminfo"
    return
  fi

  local rocblas_lib_dirs=()
  if [[ -n "${CUSTOM_ROCM_PATH}" ]]; then
    rocblas_lib_dirs+=("${CUSTOM_ROCM_PATH}/lib/rocblas/library" "${CUSTOM_ROCM_PATH}/lib64/rocblas/library")
  fi
  rocblas_lib_dirs+=(/opt/rocm/lib/rocblas/library /usr/lib64/rocblas/library /usr/lib/rocblas/library)

  local has_rocblas_dir=0
  local active_rocblas_dir=""
  for d in "${rocblas_lib_dirs[@]}"; do
    if [[ -d "${d}" ]]; then
      has_rocblas_dir=1
      active_rocblas_dir="${d}"
      break
    fi
  done

  IFS=';' read -r -a target_arr <<< "${targets}"
  local supported_list=()

  for t in "${target_arr[@]}"; do
    [[ -z "${t}" ]] && continue
    if [[ "${has_rocblas_dir}" -eq 1 ]]; then
      if compgen -G "${active_rocblas_dir}/*${t}*" >/dev/null 2>&1; then
        supported_list+=("${t}")
      fi
    else
      case "${t}" in
        gfx8*|gfx900|gfx902|gfx904|gfx909|gfx90c|gfx101*) ;;
        *) supported_list+=("${t}") ;;
      esac
    fi
  done

  if [[ "${#supported_list[@]}" -gt 0 ]]; then
    ROCM_ARCH_SUPPORTED=1
    ROCM_GFX_TARGETS="$(IFS=';'; echo "${supported_list[*]}")"
    ROCM_SUPPORT_NOTE="rocBLAS kernels present in ${active_rocblas_dir:-system}"
  else
    ROCM_ARCH_SUPPORTED=0
    ROCM_SUPPORT_NOTE="rocBLAS (${active_rocblas_dir:-system}) has no kernels for ${targets}"
  fi
}

probe_hardware_and_drivers() {
  # PCI GPU enumeration (works via lspci or /sys/bus/pci fallback)
  if command -v lspci >/dev/null 2>&1; then
    GPU_LINES="$(lspci 2>/dev/null | grep -iE 'VGA compatible controller|3D controller|Display controller' || true)"
  elif [[ -d /sys/bus/pci/devices ]]; then
    for dev in /sys/bus/pci/devices/*; do
      [[ -f "${dev}/class" && -f "${dev}/vendor" ]] || continue
      local cls vendor
      cls="$(cat "${dev}/class" 2>/dev/null || true)"
      vendor="$(cat "${dev}/vendor" 2>/dev/null || true)"
      if [[ "${cls}" == 0x03* ]]; then
        case "${vendor}" in
          0x10de) GPU_LINES+=$'PCI Display Controller: NVIDIA Corporation\n' ;;
          0x1002) GPU_LINES+=$'PCI Display Controller: AMD/ATI\n' ;;
          0x8086) GPU_LINES+=$'PCI Display Controller: Intel Corporation\n' ;;
        esac
      fi
    done
  fi

  # Check DRM render nodes (/dev/dri/renderD*)
  if [[ -d /dev/dri ]] && compgen -G "/dev/dri/renderD*" >/dev/null 2>&1; then
    HAS_DRM_RENDER=1
  fi

  # --- NVIDIA detection (hardware + proprietary driver + CUDA compiler/repo) ---
  if grep -qi 'nvidia' <<< "${GPU_LINES}" || [[ -e /dev/nvidia0 ]] || [[ -e /proc/driver/nvidia/version ]]; then
    HAS_NVIDIA_HW=1
  fi

  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then
    HAS_NVIDIA_DRIVER=1
    HAS_NVIDIA_HW=1
  elif [[ -e /proc/driver/nvidia/version ]] || (command -v lsmod >/dev/null 2>&1 && lsmod | grep -qE '^nvidia(_drm|_modeset)?\b'); then
    HAS_NVIDIA_DRIVER=1
    HAS_NVIDIA_HW=1
  fi

  for candidate in "$(command -v nvcc 2>/dev/null || true)" /usr/local/cuda/bin/nvcc /opt/cuda/bin/nvcc; do
    if [[ -n "${candidate}" && -x "${candidate}" ]]; then
      NVIDIA_NVCC_BIN="${candidate}"
      break
    fi
  done

  if [[ "${HAS_NVIDIA_DRIVER}" -eq 1 && -z "${NVIDIA_NVCC_BIN}" ]] && command -v "${DNF_BIN}" >/dev/null 2>&1; then
    if "${DNF_BIN}" list --available cuda-toolkit >/dev/null 2>&1; then
      CUDA_REPO_AVAILABLE=1
    fi
  fi

  # --- AMD / ROCm detection (custom --rocm-path / $ROCM_PATH / /opt/rocm / Fedora /usr) ---
  if grep -qiE 'amd|ati|radeon' <<< "${GPU_LINES}"; then
    HAS_AMD_HW=1
  fi
  if [[ -e /dev/kfd ]]; then
    HAS_KFD=1
  fi

  if [[ -n "${CUSTOM_ROCM_PATH}" ]]; then
    ROCM_ROOT_DETECTED="${CUSTOM_ROCM_PATH}"
    if [[ "${CUSTOM_ROCM_PATH}" != "/usr" ]]; then
      USING_CUSTOM_ROCM=1
    fi
  elif [[ -d /opt/rocm ]]; then
    ROCM_ROOT_DETECTED="/opt/rocm"
    USING_CUSTOM_ROCM=1
  elif [[ -x /usr/bin/hipcc ]]; then
    ROCM_ROOT_DETECTED="/usr"
  fi

  local hipcc_candidates=()
  [[ -n "${CUSTOM_ROCM_PATH}" ]] && hipcc_candidates+=("${CUSTOM_ROCM_PATH}/bin/hipcc")
  hipcc_candidates+=("$(command -v hipcc 2>/dev/null || true)" /opt/rocm/bin/hipcc /usr/bin/hipcc)

  for candidate in "${hipcc_candidates[@]}"; do
    if [[ -n "${candidate}" && -x "${candidate}" ]]; then
      HIPCC_BIN="${candidate}"
      break
    fi
  done

  local rocminfo_bin=""
  for candidate in "${CUSTOM_ROCM_PATH:+${CUSTOM_ROCM_PATH}/bin/rocminfo}" "$(command -v rocminfo 2>/dev/null || true)" /opt/rocm/bin/rocminfo /usr/bin/rocminfo; do
    if [[ -n "${candidate}" && -x "${candidate}" ]]; then
      rocminfo_bin="${candidate}"
      break
    fi
  done

  if [[ -n "${CUSTOM_ROCM_ARCH}" ]]; then
    ROCM_GFX_TARGETS="${CUSTOM_ROCM_ARCH}"
    check_rocm_arch_support "${ROCM_GFX_TARGETS}"
  elif [[ -n "${rocminfo_bin}" && "${HAS_KFD}" -eq 1 ]]; then
    # Match concrete ISA names only (e.g. gfx900, gfx1100, gfx90a) — exclude family names like "gfx9"
    ROCM_GFX_TARGETS="$("${rocminfo_bin}" 2>/dev/null | grep -oE '\bgfx[0-9]{3,4}[0-9a-z]*\b' | sort -u | paste -sd ';' - || true)"
    check_rocm_arch_support "${ROCM_GFX_TARGETS}"
  fi

  # --- Intel / SYCL detection ---
  if grep -qi 'intel' <<< "${GPU_LINES}"; then
    HAS_INTEL_HW=1
  fi
  if command -v icpx >/dev/null 2>&1 || [[ -f /opt/intel/oneapi/setvars.sh ]]; then
    HAS_ONEAPI_SYCL=1
  fi

  # --- Vulkan detection (prefer real physical GPU names from vulkaninfo, else vendor ICDs) ---
  if command -v vulkaninfo >/dev/null 2>&1; then
    local vk_devs
    vk_devs="$(vulkaninfo --summary 2>/dev/null | awk '
      /deviceType/ { is_hw = ($0 ~ /DISCRETE_GPU|INTEGRATED_GPU/) }
      /deviceName/ {
        sub(/^.*deviceName[[:space:]]*=[[:space:]]*/, "");
        if (is_hw) print $0;
      }' | sort -u | paste -sd ', ' - || true)"
    if [[ -n "${vk_devs}" ]]; then
      HAS_HW_VULKAN_ICD=1
      VULKAN_SUMMARY="${vk_devs}"
    fi
  fi

  if [[ "${HAS_HW_VULKAN_ICD}" -eq 0 ]]; then
    local matched_icds=()
    for dir in /usr/share/vulkan/icd.d /etc/vulkan/icd.d /usr/local/share/vulkan/icd.d; do
      [[ -d "${dir}" ]] || continue
      if [[ "${HAS_NVIDIA_HW}" -eq 1 ]] && compgen -G "${dir}/nvidia_icd*.json" >/dev/null 2>&1; then
        matched_icds+=("nvidia_icd")
      fi
      if [[ "${HAS_AMD_HW}" -eq 1 ]] && compgen -G "${dir}/radeon_icd*.json" >/dev/null 2>&1; then
        matched_icds+=("radeon_icd (Mesa RADV)")
      fi
      if [[ "${HAS_INTEL_HW}" -eq 1 ]] && compgen -G "${dir}/intel*_icd*.json" >/dev/null 2>&1; then
        matched_icds+=("intel_icd (Mesa ANV)")
      fi
    done
    if [[ "${#matched_icds[@]}" -gt 0 ]]; then
      HAS_HW_VULKAN_ICD=1
      VULKAN_SUMMARY="$(printf '%s\n' "${matched_icds[@]}" | sort -u | paste -sd ', ' -)"
    fi
  fi
}

RESOLVED_BACKEND=""
BACKEND_REASON=""

select_backend() {
  if [[ "${BACKEND}" != "auto" ]]; then
    RESOLVED_BACKEND="${BACKEND}"
    if [[ "${RESOLVED_BACKEND}" == "rocm" ]]; then
      BACKEND_REASON="Forced ROCm/HIP backend (root: ${ROCM_ROOT_DETECTED:-/usr}, arch: ${ROCM_GFX_TARGETS:-auto})"
      if [[ "${USING_CUSTOM_ROCM}" -eq 1 ]]; then
        BACKEND_REASON+=" — using custom ROCm stack (skipping Fedora ROCm DNF packages)"
      fi
    else
      BACKEND_REASON="Explicitly requested via --backend ${BACKEND}"
    fi
    if [[ "${RESOLVED_BACKEND}" == "cuda" && -z "${NVIDIA_NVCC_BIN}" && "${CUDA_REPO_AVAILABLE}" -eq 1 ]]; then
      INSTALL_CUDA_TOOLKIT_PKG=1
    fi
    return
  fi

  # Priority 1: Active NVIDIA proprietary driver + CUDA toolchain (or CUDA repo ready)
  if [[ "${HAS_NVIDIA_DRIVER}" -eq 1 && -n "${NVIDIA_NVCC_BIN}" ]]; then
    RESOLVED_BACKEND="cuda"
    BACKEND_REASON="NVIDIA proprietary driver + CUDA compiler detected (${NVIDIA_NVCC_BIN})"
    return
  fi

  if [[ "${HAS_NVIDIA_DRIVER}" -eq 1 && "${CUDA_REPO_AVAILABLE}" -eq 1 ]]; then
    RESOLVED_BACKEND="cuda"
    INSTALL_CUDA_TOOLKIT_PKG=1
    BACKEND_REASON="NVIDIA proprietary driver detected and 'cuda-toolkit' package is available in DNF repos"
    return
  fi

  # Priority 2: Hardware Vulkan (default for AMD Mesa RADV, Intel Mesa ANV, and NVIDIA without CUDA)
  # Pass --rocm (and optional --rocm-path <dir>) to explicitly build with ROCm/HIP instead.
  if [[ "${HAS_HW_VULKAN_ICD}" -eq 1 || ( "${HAS_DRM_RENDER}" -eq 1 && ( "${HAS_NVIDIA_HW}" -eq 1 || "${HAS_AMD_HW}" -eq 1 || "${HAS_INTEL_HW}" -eq 1 ) ) ]]; then
    RESOLVED_BACKEND="vulkan"
    if [[ "${HAS_NVIDIA_DRIVER}" -eq 1 ]]; then
      BACKEND_REASON="NVIDIA driver detected without CUDA toolkit (nvcc) — using Vulkan backend (${VULKAN_SUMMARY:-NVIDIA Vulkan}). Pass --cuda after installing cuda-toolkit if preferred."
    elif [[ "${HAS_AMD_HW}" -eq 1 ]]; then
      BACKEND_REASON="AMD GPU detected — defaulting to Vulkan/RADV backend (${VULKAN_SUMMARY:-Mesa RADV}). Pass --rocm (or --rocm --rocm-path <dir>) to build with ROCm instead."
    elif [[ "${HAS_INTEL_HW}" -eq 1 ]]; then
      BACKEND_REASON="Intel GPU detected — defaulting to Vulkan/ANV backend (${VULKAN_SUMMARY:-Mesa ANV})"
    else
      BACKEND_REASON="Hardware Vulkan GPU detected (${VULKAN_SUMMARY:-/dev/dri/renderD*})"
    fi
    return
  fi

  # Priority 3: Headless AMD ROCm compute node (no hardware Vulkan present)
  if [[ "${HAS_AMD_HW}" -eq 1 && "${HAS_KFD}" -eq 1 && "${ROCM_ARCH_SUPPORTED}" -eq 1 && -n "${HIPCC_BIN}" ]]; then
    RESOLVED_BACKEND="rocm"
    BACKEND_REASON="Headless AMD GPU with supported ROCm/HIP stack detected (${ROCM_GFX_TARGETS}: ${ROCM_SUPPORT_NOTE})"
    return
  fi

  # Priority 4: Active Intel oneAPI SYCL stack (headless / no Vulkan)
  if [[ "${HAS_INTEL_HW}" -eq 1 && "${HAS_ONEAPI_SYCL}" -eq 1 ]]; then
    RESOLVED_BACKEND="sycl"
    BACKEND_REASON="Intel GPU with oneAPI SYCL toolchain detected"
    return
  fi

  # Priority 5: CPU + OpenBLAS fallback
  RESOLVED_BACKEND="cpu"
  BACKEND_REASON="No hardware GPU / Vulkan ICD / CUDA / ROCm driver detected — using native CPU + OpenBLAS"
}

probe_hardware_and_drivers
select_backend

echo "----------------------------------------------------------------------"
echo "  Hardware & Driver Detection Summary"
echo "----------------------------------------------------------------------"
if [[ -n "${GPU_LINES}" ]]; then
  while IFS= read -r line; do
    [[ -n "${line}" ]] && echo "  GPU         : ${line}"
  done <<< "${GPU_LINES}"
else
  echo "  GPU         : None detected (headless / virtual / CPU-only)"
fi
echo "  NVIDIA Drv  : $( [[ ${HAS_NVIDIA_DRIVER} -eq 1 ]] && echo "Active (nvcc: ${NVIDIA_NVCC_BIN:-not installed})" || echo "Not active" )"
if [[ "${HAS_KFD}" -eq 1 || "${USING_CUSTOM_ROCM}" -eq 1 || "${RESOLVED_BACKEND}" == "rocm" ]]; then
  echo "  AMD ROCm    : root=${ROCM_ROOT_DETECTED:-/usr}, arch=${ROCM_GFX_TARGETS:-auto} (${ROCM_SUPPORT_NOTE:-custom/forced})"
else
  echo "  AMD ROCm    : Not active"
fi
echo "  Vulkan      : ${VULKAN_SUMMARY:-none detected}"
echo "  Intel SYCL  : $( [[ ${HAS_ONEAPI_SYCL} -eq 1 ]] && echo "Detected" || echo "Not detected" )"
echo "----------------------------------------------------------------------"
log_ok "Selected llama.cpp backend: ${RESOLVED_BACKEND}"
log_info "${BACKEND_REASON}"

if [[ "${DETECT_ONLY}" -eq 1 ]]; then
  exit 0
fi

# ------------------------------------------------------------------------------
# 2. Clean Up Previous Installs (Avoid Stale Backends, Services & Launchers)
# ------------------------------------------------------------------------------
cleanup_previous_install() {
  log_step "Cleaning previous Llamero & llama.cpp install artifacts (preserving ./models & sessions)"

  local systemd_dir="${HOME}/.config/systemd/user"
  local desktop_dir="${HOME}/.local/share/applications"

  # 1. Stop and remove previous systemd user units (current + legacy names)
  if command -v systemctl >/dev/null 2>&1; then
    for unit in llamero.service llamad.service; do
      if systemctl --user is-active --quiet "${unit}" 2>/dev/null || systemctl --user is-enabled --quiet "${unit}" 2>/dev/null; then
        log_info "Stopping previous systemd user service: ${unit}"
        systemctl --user disable --now "${unit}" 2>/dev/null || true
      fi
      if [[ -f "${systemd_dir}/${unit}" ]]; then
        rm -f "${systemd_dir}/${unit}"
        log_info "Removed old unit file: ${systemd_dir}/${unit}"
      fi
    done
    systemctl --user daemon-reload 2>/dev/null || true
  fi

  # 2. Stop any running llama-server, Llamero daemon, or desktop shell from this install prefix/dir
  if command -v pkill >/dev/null 2>&1; then
    pkill -TERM -f "${INSTALL_PREFIX}/bin/llama-server" 2>/dev/null || true
    pkill -TERM -f "${APP_DIR}/server\.(m?js|ts)" 2>/dev/null || true
    pkill -TERM -f "${APP_DIR}/desktop/(main|launch)\.mjs" 2>/dev/null || true
    sleep 0.5
  fi

  # 3. Remove previous desktop launchers & CLI wrapper to prevent duplicates
  for desktop_file in "${desktop_dir}/llamero.desktop" "${desktop_dir}/llamad-studio.desktop" "${HOME}/.local/bin/llamero"; do
    if [[ -f "${desktop_file}" ]]; then
      rm -f "${desktop_file}"
      log_info "Removed previous launcher: ${desktop_file}"
    fi
  done

  # 4. Remove previous llama.cpp install from ${INSTALL_PREFIX} so old backend .so files
  #    (e.g. libggml-hip.so vs libggml-vulkan.so vs libggml-cuda.so) can never clash!
  if [[ "${SKIP_LLAMA}" -eq 0 ]]; then
    for manifest in "${INSTALL_PREFIX}/.llamero-llama-manifest.txt" "${LLAMA_SRC_DIR}/build/install_manifest.txt"; do
      if [[ -f "${manifest}" ]]; then
        log_info "Removing files from previous install manifest (${manifest})..."
        while IFS= read -r installed_path; do
          [[ -n "${installed_path}" && ( -e "${installed_path}" || -L "${installed_path}" ) ]] || continue
          if [[ "${installed_path}" == "${INSTALL_PREFIX}/"* ]]; then
            rm -f "${installed_path}"
          fi
        done < "${manifest}"
        rm -f "${manifest}"
      fi
    done

    if [[ "${INSTALL_PREFIX}" != "/" && "${INSTALL_PREFIX}" != "/usr" && "${INSTALL_PREFIX}" != "/usr/local" ]]; then
      rm -f \
        "${INSTALL_PREFIX}/bin"/llama-* \
        "${INSTALL_PREFIX}/bin"/rpc-server \
        "${INSTALL_PREFIX}/lib"/libggml*.so* \
        "${INSTALL_PREFIX}/lib"/libllama*.so* \
        "${INSTALL_PREFIX}/lib"/libmtmd*.so* \
        "${INSTALL_PREFIX}/lib"/libggml*.a \
        "${INSTALL_PREFIX}/lib"/libllama*.a \
        "${INSTALL_PREFIX}/lib64"/libggml*.so* \
        "${INSTALL_PREFIX}/lib64"/libllama*.so* \
        "${INSTALL_PREFIX}/lib64"/libmtmd*.so* \
        "${INSTALL_PREFIX}/lib64"/libggml*.a \
        "${INSTALL_PREFIX}/lib64"/libllama*.a \
        "${INSTALL_PREFIX}/include"/ggml*.h \
        "${INSTALL_PREFIX}/include"/llama*.h \
        "${INSTALL_PREFIX}/lib/pkgconfig"/llama.pc \
        "${INSTALL_PREFIX}/lib64/pkgconfig"/llama.pc \
        2>/dev/null || true

      rm -rf \
        "${INSTALL_PREFIX}/lib/cmake/ggml" \
        "${INSTALL_PREFIX}/lib/cmake/llama" \
        "${INSTALL_PREFIX}/lib64/cmake/ggml" \
        "${INSTALL_PREFIX}/lib64/cmake/llama" \
        "${LLAMA_SRC_DIR}/build" \
        2>/dev/null || true

      log_ok "Cleared previous llama.cpp binaries & backend libraries from ${INSTALL_PREFIX}"
    else
      rm -rf "${LLAMA_SRC_DIR}/build" 2>/dev/null || true
      log_warn "Skipped wildcard library scrub for system prefix '${INSTALL_PREFIX}' (used manifest only)"
    fi
  fi

  # 5. Clean previous frontend build output only in source checkouts (preserve pre-built dist/ in standalone bundle)
  if [[ ! -f "${APP_DIR}/server.mjs" && -d "${APP_DIR}/dist" ]]; then
    rm -rf "${APP_DIR}/dist"
    log_info "Removed previous frontend bundle: ${APP_DIR}/dist"
  fi

  # 6. Optional full state purge (--purge-state); never deletes ./models/*.gguf
  if [[ "${PURGE_STATE}" -eq 1 ]]; then
    rm -rf "${APP_DIR}/.llamad" "${APP_DIR}/.env"
    log_warn "Purged ${APP_DIR}/.llamad and ${APP_DIR}/.env (--purge-state). ./models was preserved."
  fi
}

cleanup_previous_install

# ------------------------------------------------------------------------------
# 3. Install Fedora 45 System Dependencies
# ------------------------------------------------------------------------------
log_step "Installing Fedora 45 build & runtime packages via ${DNF_BIN}"

BASE_PKGS=(
  git
  cmake
  ninja-build
  gcc
  gcc-c++
  make
  pkgconf-pkg-config
  libcurl-devel
  openssl-devel
  ccache
  numactl
  util-linux
  curl
  unzip
  pciutils
  python3
  nodejs
  npm
)

EXTRA_PKGS=()

case "${RESOLVED_BACKEND}" in
  vulkan)
    EXTRA_PKGS+=(vulkan-loader vulkan-loader-devel vulkan-headers vulkan-tools glslc)
    if [[ "${HAS_AMD_HW}" -eq 1 || "${HAS_INTEL_HW}" -eq 1 ]]; then
      if ! rpm -q mesa-vulkan-drivers >/dev/null 2>&1 && ! rpm -q mesa-vulkan-drivers-freeworld >/dev/null 2>&1; then
        EXTRA_PKGS+=(mesa-vulkan-drivers)
      fi
    fi
    ;;
  rocm)
    if [[ "${USING_CUSTOM_ROCM}" -eq 1 ]]; then
      log_ok "Preserving custom ROCm stack at ${ROCM_ROOT_DETECTED} (skipping Fedora ROCm DNF packages)"
    else
      EXTRA_PKGS+=(clang lld rocm-hip-devel rocblas-devel hipblas-devel rocm-comgr-devel rocm-device-libs rocm-smi rocminfo)
    fi
    ;;
  cuda)
    if [[ "${INSTALL_CUDA_TOOLKIT_PKG}" -eq 1 ]]; then
      EXTRA_PKGS+=(cuda-toolkit)
    elif [[ -z "${NVIDIA_NVCC_BIN}" ]]; then
      log_err "CUDA backend was selected, but 'nvcc' was not found and 'cuda-toolkit' is not in your enabled DNF repos."
      log_err "Either install the NVIDIA CUDA Toolkit for Fedora, or re-run with '--vulkan'."
      exit 1
    else
      log_ok "Using existing CUDA toolchain at ${NVIDIA_NVCC_BIN}"
    fi
    ;;
  sycl)
    if [[ "${HAS_ONEAPI_SYCL}" -eq 0 ]]; then
      log_err "SYCL backend selected, but Intel oneAPI (icpx / /opt/intel/oneapi/setvars.sh) was not found."
      log_err "Install Intel oneAPI Base Toolkit or re-run with '--vulkan'."
      exit 1
    fi
    ;;
  cpu)
    EXTRA_PKGS+=(openblas-devel)
    ;;
esac

if [[ "${WITH_ELECTRON}" -eq 1 ]]; then
  EXTRA_PKGS+=(gtk3 nss alsa-lib libXScrnSaver mesa-libgbm libdrm)
fi

MISSING_PKGS=()
for pkg in "${BASE_PKGS[@]}" "${EXTRA_PKGS[@]}"; do
  if ! rpm -q --whatprovides "${pkg}" >/dev/null 2>&1; then
    MISSING_PKGS+=("${pkg}")
  fi
done

if [[ "${#MISSING_PKGS[@]}" -eq 0 ]]; then
  log_ok "All required Fedora 45 packages are already installed"
else
  log_info "Installing missing packages: ${MISSING_PKGS[*]}"
  if command -v sudo >/dev/null 2>&1; then
    sudo "${DNF_BIN}" install -y --skip-unavailable "${MISSING_PKGS[@]}"
  else
    "${DNF_BIN}" install -y --skip-unavailable "${MISSING_PKGS[@]}"
  fi
fi

NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
if [[ "${NODE_MAJOR}" -lt 20 ]]; then
  log_err "Node.js 20+ is required (found $(node -v)). Please upgrade Node.js on Fedora."
  exit 1
fi
log_ok "Node.js $(node -v) & npm $(npm -v) ready"

# ------------------------------------------------------------------------------
# 4. Clone & Compile llama.cpp (llama-server + llama-cli)
# ------------------------------------------------------------------------------
LLAMA_SERVER_PATH=""

if [[ "${SKIP_LLAMA}" -eq 0 ]]; then
  log_step "Fetching and compiling llama.cpp (${RESOLVED_BACKEND} backend)"

  mkdir -p "$(dirname "${LLAMA_SRC_DIR}")" "${INSTALL_PREFIX}/bin" "${INSTALL_PREFIX}/lib64"

  if [[ -d "${LLAMA_SRC_DIR}/.git" ]]; then
    echo "Updating existing llama.cpp checkout in ${LLAMA_SRC_DIR}..."
    git -C "${LLAMA_SRC_DIR}" fetch --depth 1 origin master
    git -C "${LLAMA_SRC_DIR}" reset --hard origin/master
    git -C "${LLAMA_SRC_DIR}" clean -fdx
  else
    echo "Cloning llama.cpp into ${LLAMA_SRC_DIR}..."
    git clone --depth 1 https://github.com/ggml-org/llama.cpp.git "${LLAMA_SRC_DIR}"
  fi

  BUILD_DIR="${LLAMA_SRC_DIR}/build"
  rm -rf "${BUILD_DIR}"

  INSTALL_RPATH_LIST="${INSTALL_PREFIX}/lib64:${INSTALL_PREFIX}/lib:\$ORIGIN/../lib64:\$ORIGIN/../lib"
  if [[ "${RESOLVED_BACKEND}" == "rocm" && "${USING_CUSTOM_ROCM}" -eq 1 && -n "${ROCM_ROOT_DETECTED}" ]]; then
    INSTALL_RPATH_LIST="${ROCM_ROOT_DETECTED}/lib:${ROCM_ROOT_DETECTED}/lib64:${INSTALL_RPATH_LIST}"
  fi

  # Suppress noisy upstream deprecation warnings on Fedora 45's GCC 16 (C++20)
  QUIET_CXX_FLAGS="-Wno-deprecated-enum-enum-conversion -Wno-deprecated-declarations"
  QUIET_C_FLAGS="-Wno-deprecated-declarations"

  CMAKE_ARGS=(
    -S "${LLAMA_SRC_DIR}"
    -B "${BUILD_DIR}"
    -G Ninja
    -DCMAKE_BUILD_TYPE=Release
    -DCMAKE_INSTALL_PREFIX="${INSTALL_PREFIX}"
    -DCMAKE_INSTALL_RPATH="${INSTALL_RPATH_LIST}"
    -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON
    -DCMAKE_CXX_FLAGS="${QUIET_CXX_FLAGS}"
    -DCMAKE_C_FLAGS="${QUIET_C_FLAGS}"
    -DLLAMA_BUILD_SERVER=ON
    -DLLAMA_BUILD_TESTS=OFF
    -DLLAMA_BUILD_EXAMPLES=OFF
    -DGGML_NATIVE=ON
  )

  case "${RESOLVED_BACKEND}" in
    cuda)
      export PATH="/usr/local/cuda/bin:/opt/cuda/bin:${PATH}"
      if [[ -n "${NVIDIA_NVCC_BIN}" ]]; then
        CMAKE_ARGS+=(-DCMAKE_CUDA_COMPILER="${NVIDIA_NVCC_BIN}")
      fi
      CMAKE_ARGS+=(-DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=native)
      ;;
    rocm)
      # Support both custom ROCm stacks (--rocm-path / $ROCM_PATH / /opt/rocm) and Fedora /usr ROCm.
      # CMake 4+ rejects the hipcc wrapper for CMAKE_HIP_COMPILER, so resolve Clang directly.
      ROCM_ACTIVE_ROOT="${ROCM_ROOT_DETECTED:-/usr}"
      if [[ "${USING_CUSTOM_ROCM}" -eq 1 ]]; then
        export ROCM_PATH="${ROCM_ACTIVE_ROOT}"
        export HIP_PATH="${ROCM_ACTIVE_ROOT}"
        export PATH="${ROCM_ACTIVE_ROOT}/bin:${ROCM_ACTIVE_ROOT}/llvm/bin:${PATH}"
        CMAKE_ARGS+=(-DCMAKE_PREFIX_PATH="${ROCM_ACTIVE_ROOT}")
      fi

      HIP_CLANG=""
      if [[ -x "${ROCM_ACTIVE_ROOT}/llvm/bin/clang++" ]]; then
        HIP_CLANG="${ROCM_ACTIVE_ROOT}/llvm/bin/clang++"
      fi
      if [[ -z "${HIP_CLANG}" ]]; then
        HIPCFG_BIN="${ROCM_ACTIVE_ROOT}/bin/hipconfig"
        [[ ! -x "${HIPCFG_BIN}" ]] && HIPCFG_BIN="$(command -v hipconfig 2>/dev/null || true)"
        if [[ -n "${HIPCFG_BIN}" && -x "${HIPCFG_BIN}" ]]; then
          HIP_LLVM_DIR="$("${HIPCFG_BIN}" -l 2>/dev/null || true)"
          [[ -n "${HIP_LLVM_DIR}" && -x "${HIP_LLVM_DIR}/clang++" ]] && HIP_CLANG="${HIP_LLVM_DIR}/clang++"
        fi
      fi
      [[ -z "${HIP_CLANG}" ]] && HIP_CLANG="$(command -v clang++ 2>/dev/null || true)"

      CMAKE_ARGS+=(-DGGML_HIP=ON)
      if [[ -n "${HIP_CLANG}" && -x "${HIP_CLANG}" ]]; then
        CMAKE_ARGS+=(-DCMAKE_HIP_COMPILER="${HIP_CLANG}")
        log_info "Using HIP Clang compiler: ${HIP_CLANG}"
      fi
      if [[ -n "${ROCM_GFX_TARGETS}" ]]; then
        CMAKE_ARGS+=(-DCMAKE_HIP_ARCHITECTURES="${ROCM_GFX_TARGETS}" -DAMDGPU_TARGETS="${ROCM_GFX_TARGETS}")
        log_info "Targeting AMDGPU arch(s): ${ROCM_GFX_TARGETS}"
      fi
      ;;
    vulkan)
      CMAKE_ARGS+=(-DGGML_VULKAN=ON)
      ;;
    sycl)
      if [[ -f /opt/intel/oneapi/setvars.sh ]]; then
        set +u
        # shellcheck disable=SC1091
        source /opt/intel/oneapi/setvars.sh >/dev/null 2>&1 || true
        set -u
      fi
      CMAKE_ARGS+=(-DGGML_SYCL=ON -DCMAKE_C_COMPILER=icx -DCMAKE_CXX_COMPILER=icpx)
      ;;
    cpu)
      CMAKE_ARGS+=(-DGGML_BLAS=ON -DGGML_BLAS_VENDOR=OpenBLAS)
      ;;
  esac

  cmake "${CMAKE_ARGS[@]}"
  cmake --build "${BUILD_DIR}" --config Release --target llama-server llama-cli -j "$(nproc)"

  # Install ONLY the built binaries and shared libraries (avoids cmake --install failing
  # on unbuilt optional tools like batched-bench) and record a clean uninstall manifest.
  MANIFEST_FILE="${INSTALL_PREFIX}/.llamero-llama-manifest.txt"
  : > "${MANIFEST_FILE}"

  for bin_name in llama-server llama-cli; do
    if [[ -x "${BUILD_DIR}/bin/${bin_name}" ]]; then
      cp -f "${BUILD_DIR}/bin/${bin_name}" "${INSTALL_PREFIX}/bin/${bin_name}"
      chmod +x "${INSTALL_PREFIX}/bin/${bin_name}"
      echo "${INSTALL_PREFIX}/bin/${bin_name}" >> "${MANIFEST_FILE}"
    fi
  done

  # Copy all built .so libraries & version symlinks into ${INSTALL_PREFIX}/lib64
  shopt -s nullglob
  for lib_dir in "${BUILD_DIR}/bin" "${BUILD_DIR}/lib" "${BUILD_DIR}/lib64"; do
    [[ -d "${lib_dir}" ]] || continue
    for lib_path in "${lib_dir}/"lib*.so*; do
      lib_base="$(basename "${lib_path}")"
      cp -a "${lib_path}" "${INSTALL_PREFIX}/lib64/${lib_base}"
      echo "${INSTALL_PREFIX}/lib64/${lib_base}" >> "${MANIFEST_FILE}"
    done
  done
  shopt -u nullglob

  LLAMA_SERVER_PATH="${INSTALL_PREFIX}/bin/llama-server"
  if [[ ! -x "${LLAMA_SERVER_PATH}" ]]; then
    log_err "Failed to locate compiled llama-server binary after build."
    exit 1
  fi

  # Verify dynamic library resolution (catch any missing .so immediately)
  if command -v ldd >/dev/null 2>&1; then
    MISSING_LIBS="$(ldd "${LLAMA_SERVER_PATH}" 2>/dev/null | grep 'not found' || true)"
    if [[ -n "${MISSING_LIBS}" ]]; then
      log_err "Compiled llama-server has unresolved shared libraries:"
      echo "${MISSING_LIBS}" >&2
      exit 1
    fi
  fi

  log_ok "Built and installed llama-server at ${LLAMA_SERVER_PATH}"
  "${LLAMA_SERVER_PATH}" --version || true
  log_info "Detected llama.cpp compute devices:"
  "${LLAMA_SERVER_PATH}" --list-devices || true
else
  log_step "Skipping llama.cpp compilation (--skip-llama)"
  if command -v llama-server >/dev/null 2>&1; then
    LLAMA_SERVER_PATH="$(command -v llama-server)"
    log_ok "Using existing llama-server at ${LLAMA_SERVER_PATH}"
  else
    LLAMA_SERVER_PATH="llama-server"
    log_warn "llama-server not found on PATH; Llamero will run in auto/simulated mode until installed."
  fi
fi

# Ensure ${INSTALL_PREFIX}/bin is in user's shell PATH for future logins
if [[ ":${PATH}:" != *":${INSTALL_PREFIX}/bin:"* ]]; then
  for rc_file in "${HOME}/.bashrc" "${HOME}/.zshrc"; do
    if [[ -f "${rc_file}" ]] && ! grep -q "${INSTALL_PREFIX}/bin" "${rc_file}"; then
      printf '\n# Added by Llamero Fedora setup\nexport PATH="%s/bin:$PATH"\n' "${INSTALL_PREFIX}" >> "${rc_file}"
    fi
  done
  export PATH="${INSTALL_PREFIX}/bin:${PATH}"
fi

# ------------------------------------------------------------------------------
# 5. Install Minimal Runtime Dependencies (No Vite / Dev Bloat in Standalone)
# ------------------------------------------------------------------------------
IS_STANDALONE_BUNDLE=0
if [[ -f "${APP_DIR}/server.mjs" && -f "${APP_DIR}/dist/index.html" ]]; then
  IS_STANDALONE_BUNDLE=1
fi

cd "${APP_DIR}"
if [[ "${IS_STANDALONE_BUNDLE}" -eq 1 ]]; then
  log_step "Installing minimal runtime dependencies (express, dotenv, yaml, qrcode — zero Vite/dev bloat)"
  rm -rf "${APP_DIR}/node_modules"
  npm install --omit=dev --no-audit --no-fund
  node --check "${APP_DIR}/server.mjs"
  node -e "Promise.all(['express','dotenv/config','yaml','qrcode'].map((m) => import(m))).catch((e) => { console.error(e); process.exit(1); })"
  log_ok "Runtime dependencies installed and verified (using pre-built server.mjs + dist/)"
else
  log_step "Installing npm dependencies and building Llamero app from source"
  if [[ -f package-lock.json ]]; then
    npm ci || npm install --legacy-peer-deps
  else
    npm install || npm install --legacy-peer-deps
  fi
  npm run lint
  LLAMERO_BUILD_TARGET=app LLAMERO_OUT_DIR="${APP_DIR}/dist" npm run build:app
  log_ok "Standalone application frontend bundle compiled to ${APP_DIR}/dist"
fi

if [[ "${WITH_ELECTRON}" -eq 1 ]]; then
  log_step "Installing local desktop GUI runtime (Electron)"
  npm install --no-save --no-audit --no-fund electron || npm install --no-save --no-audit --no-fund --legacy-peer-deps electron
  log_ok "Local desktop GUI runtime installed"
fi

# ------------------------------------------------------------------------------
# 6. Configure .env, models/ Directory & models.yaml
# ------------------------------------------------------------------------------
log_step "Configuring Llamero backend environment"

mkdir -p "${MODELS_DIR}" "${APP_DIR}/.llamad" \
  "${APP_DIR}/extensions/mcps" \
  "${APP_DIR}/extensions/tools" \
  "${APP_DIR}/extensions/plugins"

ENV_FILE="${APP_DIR}/.env"
set_env_var() {
  local key="$1"
  local val="$2"
  if grep -q "^${key}=" "${ENV_FILE}"; then
    sed -i "s|^${key}=.*|${key}=${val}|" "${ENV_FILE}"
  else
    echo "${key}=${val}" >> "${ENV_FILE}"
  fi
}

unset_env_var() {
  local key="$1"
  if [[ -f "${ENV_FILE}" ]]; then
    sed -i "/^${key}=/d" "${ENV_FILE}"
  fi
}

if [[ ! -f "${ENV_FILE}" ]]; then
  cat > "${ENV_FILE}" <<EOF
# Generated by setup-fedora45.sh (backend: ${RESOLVED_BACKEND})
HF_TOKEN=
LLAMA_SERVER_BIN=${LLAMA_SERVER_PATH}
MODELS_DIR=${MODELS_DIR}
LLAMAD_HOST=${HOST}
PORT=${PORT}
EOF
  log_ok "Created ${ENV_FILE}"
else
  set_env_var "LLAMA_SERVER_BIN" "${LLAMA_SERVER_PATH}"
  set_env_var "MODELS_DIR" "${MODELS_DIR}"
  set_env_var "LLAMAD_HOST" "${HOST}"
  set_env_var "PORT" "${PORT}"
  log_ok "Updated ${ENV_FILE} (preserved existing HF_TOKEN and custom vars)"
fi

# Sync backend-specific env vars cleanly so switching between ROCm and Vulkan never leaves stale paths
if [[ "${RESOLVED_BACKEND}" == "rocm" && "${USING_CUSTOM_ROCM}" -eq 1 && -n "${ROCM_ROOT_DETECTED}" ]]; then
  set_env_var "ROCM_PATH" "${ROCM_ROOT_DETECTED}"
else
  unset_env_var "ROCM_PATH"
fi

if [[ "${RESOLVED_BACKEND}" == "rocm" && -n "${HSA_OVERRIDE_GFX_VERSION:-}" ]]; then
  set_env_var "HSA_OVERRIDE_GFX_VERSION" "${HSA_OVERRIDE_GFX_VERSION}"
else
  unset_env_var "HSA_OVERRIDE_GFX_VERSION"
fi

if [[ -f "${APP_DIR}/models.yaml" && "${LLAMA_SERVER_PATH}" == /* ]]; then
  sed -i "s|^llamaServerBin:.*|llamaServerBin: ${LLAMA_SERVER_PATH}|" "${APP_DIR}/models.yaml"
  log_ok "Updated llamaServerBin in ${APP_DIR}/models.yaml"
fi

# ------------------------------------------------------------------------------
# 7. Optional: Install systemd --user Daemon (llamero.service)
# ------------------------------------------------------------------------------
SYSTEMD_DIR="${HOME}/.config/systemd/user"
SERVICE_FILE="${SYSTEMD_DIR}/llamero.service"

if [[ "${WITH_SYSTEMD}" -eq 1 ]]; then
  log_step "Installing & enabling systemd user service (${SERVICE_FILE})"
  mkdir -p "${SYSTEMD_DIR}"

  NODE_BIN="$(command -v node)"
  if [[ "${IS_STANDALONE_BUNDLE}" -eq 1 ]]; then
    SERVER_EXEC="${NODE_BIN} ${APP_DIR}/server.mjs"
  else
    SERVER_EXEC="${APP_DIR}/node_modules/.bin/tsx ${APP_DIR}/server.ts"
  fi

  EXTRA_SERVICE_ENV=""
  if [[ "${RESOLVED_BACKEND}" == "rocm" && "${USING_CUSTOM_ROCM}" -eq 1 && -n "${ROCM_ROOT_DETECTED}" ]]; then
    EXTRA_SERVICE_ENV+="Environment=ROCM_PATH=${ROCM_ROOT_DETECTED}"$'\n'
  fi
  if [[ "${RESOLVED_BACKEND}" == "rocm" && -n "${HSA_OVERRIDE_GFX_VERSION:-}" ]]; then
    EXTRA_SERVICE_ENV+="Environment=HSA_OVERRIDE_GFX_VERSION=${HSA_OVERRIDE_GFX_VERSION}"$'\n'
  fi

  cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=Llamero — Local Coding Agent Harness & llama.cpp Model Daemon
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=PORT=${PORT}
Environment=LLAMAD_HOST=${HOST}
Environment=LLAMA_SERVER_BIN=${LLAMA_SERVER_PATH}
Environment=MODELS_DIR=${MODELS_DIR}
${EXTRA_SERVICE_ENV}Environment=PATH=${INSTALL_PREFIX}/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=${SERVER_EXEC}
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF

  systemctl --user daemon-reload
  systemctl --user enable --now llamero.service
  log_ok "systemd service 'llamero.service' enabled and started"
fi

# ------------------------------------------------------------------------------
# 8. Optional: Install Fedora GNOME/KDE Desktop Entry
# ------------------------------------------------------------------------------
if [[ "${WITH_DESKTOP_ENTRY}" -eq 1 ]]; then
  log_step "Installing Fedora Applications menu launcher"
  chmod +x "${APP_DIR}/desktop/install-fedora-desktop.sh"
  bash "${APP_DIR}/desktop/install-fedora-desktop.sh"
fi

# ------------------------------------------------------------------------------
# 9. Final Summary
# ------------------------------------------------------------------------------
printf "\n${BOLD}${GREEN}======================================================================${RESET}\n"
printf "${BOLD}${GREEN}  Llamero Local Desktop GUI is installed and ready on Fedora 45!${RESET}\n"
printf "${BOLD}${GREEN}======================================================================${RESET}\n\n"
echo "  App Directory    : ${APP_DIR}"
echo "  Desktop Launcher : ${HOME}/.local/bin/llamero (and GNOME/KDE Applications menu)"
echo "  llama-server     : ${LLAMA_SERVER_PATH} (backend: ${RESOLVED_BACKEND})"
if [[ "${RESOLVED_BACKEND}" == "rocm" ]]; then
  echo "  ROCm Stack       : ${ROCM_ROOT_DETECTED:-/usr} (arch: ${ROCM_GFX_TARGETS:-auto})"
fi
echo "  Models Directory : ${MODELS_DIR}"
echo "  Extensions Dir   : ${APP_DIR}/extensions/{mcps,tools,plugins}"
echo ""
echo "  Launch the local desktop GUI:"
echo "    llamero"
echo "    (or open 'Llamero' from your Fedora Applications menu)"
echo ""
echo "  Next step: Drop .gguf files into ${MODELS_DIR} (or pull them inside"
echo "  the Hugging Face tab in Llamero) and launch 'llamero'."
echo ""
