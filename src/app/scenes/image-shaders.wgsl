struct Stage { projection: vec4f, motion: vec4f };
struct Print {
  center: vec4f,
  right: vec4f,
  down: vec4f,
  normal: vec4f,
};
@group(0) @binding(0) var<uniform> stage: Stage;
@group(1) @binding(0) var<uniform> plate: Print;
@group(1) @binding(1) var image_sampler: sampler;
@group(1) @binding(2) var photo: texture_2d<f32>;
@group(1) @binding(3) var<uniform> source_plate: Print;
@group(1) @binding(4) var source_photo: texture_2d<f32>;

const quad = array<vec2f, 6>(vec2f(0,0), vec2f(1,0), vec2f(0,1), vec2f(0,1), vec2f(1,0), vec2f(1,1));
fn project(world: vec3f) -> vec4f {
  return vec4f(world.xy * stage.projection.xy, 0.55 - world.z / 750.0, 1.0 - world.z / 850.0);
}
fn tileTravel(col: f32, row: f32) -> f32 {
  let delay = 0.012 + col*0.098 + 0.13*(0.5 + 0.5*sin(row*1.17 + col*1.82));
  return smoothstep(delay, delay+0.435, stage.motion.x);
}
struct PhotoVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) face: u32,
};
@vertex fn printVertex(@builtin(vertex_index) i: u32) -> PhotoVertex {
  let face = i / 6u;
  let uv = quad[i % 6u];
  var coord = uv;
  var z = 0.0;
  switch face {
    case 1u: { z = -4.3; }
    case 2u: { coord = vec2f(0.0, uv.y); z = -4.3 * uv.x; }
    case 3u: { coord = vec2f(1.0, uv.y); z = -4.3 * uv.x; }
    case 4u: { coord = vec2f(uv.x, 0.0); z = -4.3 * uv.y; }
    case 5u: { coord = vec2f(uv.x, 1.0); z = -4.3 * uv.y; }
    case 6u: { z = -19.0; }
    case 7u: { z = -34.0; }
    default: {}
  }
  let local = coord * 2.0 - 1.0;
  let world = plate.center.xyz + plate.right.xyz * local.x + plate.down.xyz * local.y + plate.normal.xyz * z;
  return PhotoVertex(project(world), coord, face);
}
@fragment fn printFragment(v: PhotoVertex) -> @location(0) vec4f {
  let image = textureSample(photo, image_sampler, v.uv).rgb;
  let opacity = plate.center.w;
  if opacity < 0.008 { discard; }
  if v.face >= 6u {
    let edge = min(min(v.uv.x, 1.0-v.uv.x), min(v.uv.y, 1.0-v.uv.y)*0.69);
    if edge > 0.0035 { discard; }
    let strength = select(0.20,0.39,v.face == 6u) * opacity;
    return vec4f(vec3f(0.67,0.75,0.60)*strength,strength);
  }
  if plate.normal.w > 0.00001 && v.uv.x < 0.312 {
    let col = min(3.0, floor(v.uv.x/0.078));
    let row = min(7.0, floor(v.uv.y*8.0));
    if tileTravel(col,row) > 0.008 { discard; }
  }
  if v.face != 0u {
    let shade = select(0.64, 1.0, v.face == 3u || v.face == 4u);
    return vec4f(vec3f(0.36, 0.40, 0.35) * shade * opacity, opacity);
  }
  let border = min(min(v.uv.x, 1.0-v.uv.x), min(v.uv.y, 1.0-v.uv.y)*0.69);
  let rim = 1.0 - smoothstep(0.0015, 0.004, border);
  let color = mix(image, vec3f(0.72,0.75,0.66), rim * 0.74);
  return vec4f(color * opacity, opacity);
}

struct TileVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) source_uv: vec2f,
  @location(2) target_uv: vec2f,
  @location(3) world: vec3f,
  @location(4) @interpolate(flat) t: f32,
};
fn onPaper(p: Print, uv: vec2f) -> vec3f {
  return p.center.xyz + p.right.xyz*(uv.x*2.0-1.0) + p.down.xyz*(uv.y*2.0-1.0);
}
@vertex fn tileVertex(@builtin(vertex_index) i: u32, @builtin(instance_index) tile: u32) -> TileVertex {
  let cell = i/6u;
  let uv = (vec2f(f32(cell%3u), f32(cell/3u)) + quad[i%6u])/vec2f(3.0,2.0);
  let col = f32(tile%4u);
  let row = f32(tile/4u);
  let dim = vec2f(0.078,0.125);
  let src_uv = dim*vec2f(col,row);
  let dst_uv = src_uv+vec2f(0.676,0.0);
  let source_center = onPaper(source_plate, src_uv+dim*0.5);
  let target_center = onPaper(plate,dst_uv+dim*0.5) + 0.45*plate.normal.xyz;
  let t = tileTravel(col,row);
  let arc = sin(t*3.14159265);
  let phase = row*1.17+col*1.82;
  let clock = stage.motion.y;
  let center = mix(source_center,target_center,t) + arc*vec3f(11.0*sin(phase),
    -34.0-17.0*sin(phase+clock*0.13), 58.0+17.0*cos(phase));
  let local = (uv-0.5)*2.0*dim;
  var offset = (mix(source_plate.right.xyz,plate.right.xyz,t)*local.x +
                mix(source_plate.down.xyz,plate.down.xyz,t)*local.y)*(1.0-arc*0.18);
  // Curl the interior of each print fragment while its corners rotate in 3D.
  offset.z += arc*sin(uv.x*3.14159265)*(uv.y*2.0-1.0)*4.0;
  let yaw = arc*(0.70+0.87*sin(phase+clock*0.19));
  let roll = arc*0.59*cos(phase+t*4.0);
  let x = offset.x*cos(yaw)+offset.z*sin(yaw);
  let world = center+vec3f(x*cos(roll)-offset.y*sin(roll), x*sin(roll)+offset.y*cos(roll),
                           -offset.x*sin(yaw)+offset.z*cos(yaw));
  return TileVertex(project(world),uv,src_uv+uv*dim,dst_uv+uv*dim,world,t);
}
@fragment fn tileFragment(v: TileVertex) -> @location(0) vec4f {
  let source = textureSample(source_photo,image_sampler,v.source_uv).rgb;
  let dest = textureSample(photo,image_sampler,v.target_uv).rgb;
  let normal = normalize(cross(dpdx(v.world),dpdy(v.world)));
  let inner = smoothstep(vec2f(0.0), fwidth(v.uv)*0.95, min(v.uv,1.0-v.uv));
  let edge = 1.0 - min(inner.x,inner.y);
  if v.t <= 0.008 || v.t >= 0.998 { discard; }
  let arc = sin(v.t*3.14159265);
  let surface = mix(source,dest,smoothstep(0.38,0.93,v.t));
  let sheen = abs(dot(normal, normalize(vec3f(-0.40,-0.60,0.69))));
  let lit = surface*(0.86+0.16*sheen) + pow(sheen,8.0)*vec3f(0.09,0.09,0.05)*arc;
  let rim = mix(vec3f(0.91,0.68,0.37), vec3f(0.78,0.98,0.42),smoothstep(0.2,0.8,v.t));
  let opacity = 1.0-smoothstep(0.89,0.998,v.t);
  let color = mix(lit,rim,edge*(0.18+0.65*arc));
  return vec4f(color*opacity,opacity);
}

struct DustVertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
};
@vertex fn particleVertex(
  @builtin(vertex_index) i: u32,
  @location(0) center_size: vec4f,
  @location(1) transform: vec4f,
  @location(2) tint: vec4f,
) -> DustVertex {
  let uv = quad[i % 6u] - 0.5;
  let face = i / 6u;
  let half_depth = center_size.w * 0.33;
  let right = vec3f(transform.x, transform.y, 0.08) * center_size.w;
  let down = vec3f(-transform.y, transform.x, -0.05) * center_size.w * transform.z;
  let back = vec3f(-0.52,-0.84,-0.85) * half_depth;
  var world = center_size.xyz + right*uv.x + down*uv.y;
  var light = 1.0;
  if face == 1u {
    world = center_size.xyz + right*uv.x - down*0.5 + back*(uv.y+0.5);
    light = 1.23;
  } else if face == 2u {
    world = center_size.xyz - right*0.5 + down*uv.y + back*(uv.x+0.5);
    light = 0.59;
  }
  let alpha = transform.w;
  return DustVertex(project(world), vec4f(min(vec3f(1.0), tint.rgb * tint.w * light) * alpha, alpha));
}
@fragment fn particleFragment(v: DustVertex) -> @location(0) vec4f {
  if v.color.a < 0.008 { discard; }
  return v.color;
}
