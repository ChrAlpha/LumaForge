import {
  LUMA_COLOR_BALANCE_WGSL,
  LUMA_COLOR_DISPLAY_BASE_WGSL,
  LUMA_COLOR_HDR_OUTPUT_WGSL,
  LUMA_COLOR_HDR_PREVIEW_WGSL,
  LUMA_COLOR_LUT_WGSL,
  LUMA_COLOR_OKLAB_WGSL,
  LUMA_COLOR_RANGE_WGSL,
  LUMA_COLOR_SELECTIVE_COLOR_WGSL,
  LUMA_COLOR_TONE_WGSL,
  LUMA_COLOR_TRANSFER_WGSL,
  LUMA_COLOR_USER_SATURATION_WGSL,
} from '@lumaforge/luma-color-runtime/wgsl'

import type { ShaderSpecialization } from './specialization'
import { specializeProcessShader } from './specialization'

export const UNIFORM_BUFFER_STRUCT = /* wgsl */ `
struct ProcessUniforms {
  inputToLutGamut: mat3x3f,
  lutOutputToDisplayGamut: mat3x3f,

  lutDomainMin: vec3f,
  intensity: f32,
  lutDomainMax: vec3f,
  rawRenderExposureMultiplier: f32,
  userColorBalanceGain: vec3f,
  userExposureMultiplier: f32,

  userContrastAmount: f32,
  userContrastFactor: f32,
  userHighlights: f32,
  userShadows: f32,
  userWhites: f32,
  userBlacks: f32,
  userSaturation: f32,
  userVibrance: f32,
  selectiveColorChromaClamp: vec2f,
  lutSize: f32,

  viewMode: i32,
  useLut: i32,
  lutInputTransfer: i32,
  lutOutputTransfer: i32,
  lutRole: i32,
  lutInputRange: i32,
  lutOutputRange: i32,
  selectiveColorActive: i32,
  hdrView: i32,
}
`

// One oversized triangle has no diagonal seam and needs no vertex buffer.
export const VERTEX_SHADER = /* wgsl */ `
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) texCoord: vec2f,
}
@vertex
fn main(@builtin(vertex_index) index: u32) -> VertexOutput {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  var out: VertexOutput;
  out.position = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.texCoord = uv;
  return out;
}
`

const PROCESS_FRAGMENT_HEADER_U16 = /* wgsl */ `
${UNIFORM_BUFFER_STRUCT}

@group(0) @binding(0) var<uniform> params: ProcessUniforms;
@group(1) @binding(0) var inputTexture: texture_2d<u32>;
@group(1) @binding(1) var inputSampler: sampler;
@group(2) @binding(0) var lutTexture: texture_3d<f32>;
@group(2) @binding(1) var lutSampler: sampler;
@group(3) @binding(0) var selectiveColorTexture: texture_2d<f32>;
`

const PROCESS_FRAGMENT_BODY = /* wgsl */ `
const VIEW_MODE_PROCESSED: i32 = 0;
const VIEW_MODE_ORIGINAL: i32 = 1;
const HDR_VIEW_NONE: i32 = 0;
const HDR_VIEW_ABOVE_SDR: i32 = 1;
const HDR_VIEW_STOP_DOWN: i32 = 2;
const HDR_VIEW_EXTENDED: i32 = 3;

${LUMA_COLOR_TRANSFER_WGSL}
${LUMA_COLOR_RANGE_WGSL}
${LUMA_COLOR_LUT_WGSL}
${LUMA_COLOR_BALANCE_WGSL}
${LUMA_COLOR_DISPLAY_BASE_WGSL}
${LUMA_COLOR_TONE_WGSL}
${LUMA_COLOR_OKLAB_WGSL}
${LUMA_COLOR_SELECTIVE_COLOR_WGSL}
${LUMA_COLOR_USER_SATURATION_WGSL}
${LUMA_COLOR_HDR_OUTPUT_WGSL}
${LUMA_COLOR_HDR_PREVIEW_WGSL}

fn processColor(technicalBaseSceneLinearProPhoto: vec3f) -> vec4f {
  let colorBalancedSceneLinearProPhoto = applyUserColorBalance(
    technicalBaseSceneLinearProPhoto,
    params.userColorBalanceGain
  );
  var editedBaseSceneLinearProPhoto = applyUserTone(
    colorBalancedSceneLinearProPhoto,
    params.userExposureMultiplier,
    params.userContrastAmount,
    params.userContrastFactor,
    params.userHighlights,
    params.userShadows,
    params.userWhites,
    params.userBlacks
  );
  editedBaseSceneLinearProPhoto = applyUserSaturation(
    editedBaseSceneLinearProPhoto,
    params.userSaturation,
    params.userVibrance
  );
  if (params.selectiveColorActive != 0) {
    editedBaseSceneLinearProPhoto = applyUserSelectiveColor(editedBaseSceneLinearProPhoto);
  }
  let technicalBaseDisplayLinear =
    baseDisplayLinear(technicalBaseSceneLinearProPhoto);
  let editedBaseDisplayLinear =
    baseDisplayLinear(editedBaseSceneLinearProPhoto);
  let technicalBaseDisplayColor = linearToSrgb(technicalBaseDisplayLinear);
  let editedBaseDisplayColor = linearToSrgb(editedBaseDisplayLinear);
  // Export blends display-domain LUT looks against the unclamped encoded base.
  let editedBaseDisplayExtended = linearToSrgbExtended(editedBaseDisplayLinear);
  var styledColor = editedBaseDisplayColor;
  let intensity = clamp(params.intensity, 0.0, 1.0);
  // What an HDR view draws from: the scene the look renders, and the SDR
  // picture in display light, as the gain-map export reads them.
  var hdrSceneLinearProPhoto = editedBaseSceneLinearProPhoto;
  var sdrDisplayLinear = editedBaseDisplayLinear;

  if (params.useLut != 0) {
    if (isHdrOutputTransfer(params.lutOutputTransfer)) {
      // An HDR output's light is the look's HDR rendition; its SDR picture
      // is that light through the EETF. Both mix with the edited scene in
      // linear light.
      let lutLight = hdrLutOutputDisplayLinear(editedBaseSceneLinearProPhoto, editedBaseDisplayLinear);
      let sdrLook = hdrToSdrDisplayLinear(max(lutLight, vec3f(0.0)));
      let mixedDisplayLinear = mix(editedBaseDisplayLinear, sdrLook, intensity);
      styledColor = linearToSrgb(mixedDisplayLinear);
      sdrDisplayLinear = mixedDisplayLinear;
      hdrSceneLinearProPhoto = hdrLutLookSceneLinearProPhoto(
        editedBaseSceneLinearProPhoto,
        lutLight,
        intensity
      );
    } else if (isSceneCreativeLut()) {
      let lutOutputDisplayLinear = sceneLutOutputDisplayLinear(editedBaseSceneLinearProPhoto);
      let styledDisplayLinear = max(lutOutputDisplayLinear, vec3f(0.0));
      let mixedDisplayLinear = mix(editedBaseDisplayLinear, styledDisplayLinear, intensity);
      styledColor = linearToSrgb(mixedDisplayLinear);
      sdrDisplayLinear = mixedDisplayLinear;
      hdrSceneLinearProPhoto = hdrLutLookSceneLinearProPhoto(
        editedBaseSceneLinearProPhoto,
        lutOutputDisplayLinear,
        intensity
      );
    } else if (isOutputLut()) {
      styledColor = mix(editedBaseDisplayExtended, applyCombinedOutputLut(editedBaseSceneLinearProPhoto), intensity);
    } else {
      styledColor = mix(editedBaseDisplayExtended, applyDisplayLut(editedBaseSceneLinearProPhoto), intensity);
    }
  }

  // An HDR view replaces the SDR picture of a look with an HDR rendition,
  // drawn from the same scene value the gain-map export reads. The host
  // sends HDR_VIEW_NONE for any look that has none.
  if (params.viewMode == VIEW_MODE_ORIGINAL) {
    styledColor = technicalBaseDisplayColor;
  } else if (params.hdrView == HDR_VIEW_ABOVE_SDR) {
    styledColor = linearToSrgb(
      hdrAboveSdrDisplayLinear(hdrSceneLinearProPhoto, sdrDisplayLinear)
    );
  } else if (params.hdrView == HDR_VIEW_STOP_DOWN) {
    styledColor = linearToSrgb(hdrStopDownDisplayLinear(hdrSceneLinearProPhoto));
  } else if (params.hdrView == HDR_VIEW_EXTENDED) {
    // Above SDR white for a display that shows it: no upper clamp.
    return vec4f(
      linearToSrgbExtended(hdrRenditionDisplayLinear(hdrSceneLinearProPhoto)),
      1.0
    );
  }

  return vec4f(clamp01v(styledColor), 1.0);
}
`

export const PROCESS_FRAGMENT_SHADER_U16 = /* wgsl */ `
${PROCESS_FRAGMENT_HEADER_U16}

fn linearProPhotoToLinearSrgb(color: vec3f) -> vec3f {
  return vec3f(
    dot(color, vec3f(2.034367543, -0.727634474, -0.306733069)),
    dot(color, vec3f(-0.228826798, 1.231753396, -0.002926598)),
    dot(color, vec3f(-0.008558424, -0.153268204, 1.161826628))
  );
}

fn readInputSceneLinearProPhoto(uv: vec2f) -> vec3f {
  let dims = textureDimensions(inputTexture);
  let coord = vec2u(
    min(u32(uv.x * f32(dims.x)), dims.x - 1u),
    min(u32(uv.y * f32(dims.y)), dims.y - 1u)
  );
  let color = textureLoad(inputTexture, coord, 0);
  return vec3f(f32(color.r), f32(color.g), f32(color.b)) / 65535.0;
}

${PROCESS_FRAGMENT_BODY}

@fragment
fn main(@location(0) texCoord: vec2f) -> @location(0) vec4f {
  let sceneLinear = readInputSceneLinearProPhoto(texCoord) * params.rawRenderExposureMultiplier;
  return processColor(sceneLinear);
}
`

export const PREVIEW_OUTPUT_SHADER = /* wgsl */ `
@group(0) @binding(0) var processedTexture: texture_2d<f32>;
@group(0) @binding(1) var processedSampler: sampler;

// No upper clamp: an 8-bit target clamps on write, and a float canvas with
// extended tone mapping shows the HDR rendition's values above SDR white.
@fragment
fn main(@location(0) texCoord: vec2f) -> @location(0) vec4f {
  let color = textureSampleLevel(processedTexture, processedSampler, texCoord, 0.0).rgb;
  return vec4f(max(color, vec3f(0.0)), 1.0);
}
`

// float32-filterable is optional. Keep full-float LUT precision on baseline
// devices with explicit trilinear interpolation rather than quantizing to FP16.
const UNFILTERABLE_LUT = /* wgsl */ `
fn sampleUnfilterableLut(color: vec3f) -> vec3f {
  let last = vec3i(textureDimensions(lutTexture)) - vec3i(1);
  let p = clamp(color, vec3f(0.0), vec3f(1.0)) * vec3f(last);
  let lo = vec3i(floor(p));
  let hi = min(lo + vec3i(1), last);
  let f = fract(p);
  let c00 = mix(textureLoad(lutTexture, lo, 0).rgb,
    textureLoad(lutTexture, vec3i(hi.x, lo.y, lo.z), 0).rgb, f.x);
  let c10 = mix(textureLoad(lutTexture, vec3i(lo.x, hi.y, lo.z), 0).rgb,
    textureLoad(lutTexture, vec3i(hi.x, hi.y, lo.z), 0).rgb, f.x);
  let c01 = mix(textureLoad(lutTexture, vec3i(lo.x, lo.y, hi.z), 0).rgb,
    textureLoad(lutTexture, vec3i(hi.x, lo.y, hi.z), 0).rgb, f.x);
  let c11 = mix(textureLoad(lutTexture, vec3i(lo.x, hi.y, hi.z), 0).rgb,
    textureLoad(lutTexture, hi, 0).rgb, f.x);
  return mix(mix(c00, c10, f.y), mix(c01, c11, f.y), f.z);
}
`

// Processing is exactly one fragment per RGB16 input texel. Filtering is
// performed only by the output pass, after the complete color pipeline.
export function createProcessShader(
  filterable: boolean,
  specialization?: ShaderSpecialization,
) {
  let code = PROCESS_FRAGMENT_SHADER_U16
  if (!filterable)
    code =
      UNFILTERABLE_LUT +
      code.replace(
        'textureSampleLevel(lutTexture, lutSampler, lutTextureCoordinate(normalizedColor), 0.0).rgb',
        'sampleUnfilterableLut(normalizedColor)',
      )
  return specialization ? specializeProcessShader(code, specialization) : code
}
