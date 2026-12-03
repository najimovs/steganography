@group(0) @binding(0) var<uniform> projection: vec4f;
@group(0) @binding(1) var imageSampler: sampler;
@group(0) @binding(2) var photo: texture_2d<f32>;

const corners = array<vec2f, 6>(
  vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
  vec2f(0, 1), vec2f(1, 0), vec2f(1, 1),
);

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) photoUV: vec2f,
  @location(1) faceUV: vec2f,
  @location(2) pigment: vec3f,
  @location(3) freeFlight: f32,
  @location(4) opacity: f32,
  @location(5) faceLight: f32,
  @location(6) absorption: f32,
};

@vertex fn vertexMain(
  @builtin(vertex_index) vertex: u32,
  @location(0) centerAndOpacity: vec4f,
  @location(1) rightAndAbsorption: vec4f,
  @location(2) downAndThickness: vec4f,
  @location(3) sourceRect: vec4f,
  @location(4) pigmentAndFlight: vec4f,
) -> VertexOutput {
  let face = vertex / 6u;
  let faceUV = corners[vertex % 6u];
  let thickness = downAndThickness.w;
  var local = faceUV;
  var depth = 0.0;
  var faceLight = 1.0;

  // Front, back, left, right, top, bottom. As thickness approaches zero
  // the photo patches lie on a single plane and join their neighbors.
  switch face {
    case 1u: {
      depth = -thickness;
      faceLight = 0.48;
    }
    case 2u, 3u: {
      local = vec2f(select(0.0, 1.0, face == 3u), faceUV.y);
      depth = -thickness * faceUV.x;
      faceLight = 0.64;
    }
    case 4u, 5u: {
      local = vec2f(faceUV.x, select(0.0, 1.0, face == 5u));
      depth = -thickness * faceUV.y;
      faceLight = 1.13;
    }
    default: {}
  }

  let right = rightAndAbsorption.xyz;
  let down = downAndThickness.xyz;
  let normal = normalize(cross(right, down) + vec3f(0, 0, 0.000001));
  let world = centerAndOpacity.xyz + right * (local.x - 0.5)
    + down * (local.y - 0.5) + normal * depth;

  var output: VertexOutput;
  output.position = vec4f(projection.xy * world.xy, 0.54 - world.z / 700.0, 1.0 - world.z / 650.0);
  output.photoUV = sourceRect.xy + sourceRect.zw * local;
  output.faceUV = faceUV;
  output.pigment = pigmentAndFlight.rgb;
  output.freeFlight = pigmentAndFlight.w;
  output.opacity = centerAndOpacity.w;
  output.faceLight = faceLight * (0.85 + 0.15 * abs(normal.z));
  output.absorption = rightAndAbsorption.w;
  return output;
}

@fragment fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  let photograph = textureSample(photo, imageSampler, input.photoUV).rgb;
  let pixelWidth = max(fwidth(input.faceUV) * 0.72, vec2f(0.00001));
  let inside = smoothstep(vec2f(0.0), pixelWidth, min(input.faceUV, 1.0 - input.faceUV));
  let edge = 1.0 - min(inside.x, inside.y);
  if input.opacity < 0.014 {
    discard;
  }

  let surface = mix(photograph, input.pigment, input.freeFlight * 0.84);
  let rim = edge * input.freeFlight * (0.24 + 0.60 * input.absorption);
  let shell = mix(surface, vec3f(0.88, 0.96, 0.67), rim);
  let shade = mix(1.0, input.faceLight, input.freeFlight);
  let contactLight = vec3f(0.13, 0.16, 0.07) * input.absorption * input.freeFlight;
  return vec4f((shell * shade + contactLight) * input.opacity, input.opacity);
}
