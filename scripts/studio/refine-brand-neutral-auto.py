"""Refine the credited generic Indian auto GLB with small, neutral detail geometry.

Usage: blender -b --threads 2 --python scripts/studio/refine-brand-neutral-auto.py -- input.glb output.glb
The source and its attribution are retained; no manufacturer marks are added.
"""
import bpy, json, math, struct, sys
from pathlib import Path
from mathutils import Vector

source, destination = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)

def material(name, color, metallic, roughness):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bs = m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (*color, 1)
    bs.inputs['Metallic'].default_value = metallic
    bs.inputs['Roughness'].default_value = roughness
    if 'Sheen Weight' in bs.inputs: bs.inputs['Sheen Weight'].default_value = .12
    return m

rubber = material('Tire tread rubber', (.012, .014, .014), 0, .88)
wiper_mat = material('Wiper rubber and satin steel', (.045, .05, .052), .24, .48)

def solid_material(m, color, metallic, roughness):
    m.use_nodes = True
    m.node_tree.nodes.clear()
    bs = m.node_tree.nodes.new('ShaderNodeBsdfPrincipled')
    output = m.node_tree.nodes.new('ShaderNodeOutputMaterial')
    m.node_tree.links.new(bs.outputs['BSDF'], output.inputs['Surface'])
    bs.inputs['Base Color'].default_value = (*color, 1)
    bs.inputs['Metallic'].default_value = metallic
    bs.inputs['Roughness'].default_value = roughness
    m.diffuse_color = (*color, 1)
    return m

canopy = bpy.data.objects.get('Canopy_Roof')
if canopy:
    for m in canopy.data.materials:
        if not m: continue
        m.name = 'Canopy_Roof'
        solid_material(m, (.88, .59, .035), 0, .82)
# The source splits the soft shell between a named roof mesh and a textured
# source panel named "conopy_trim". Use a solid fabric colour so the panel does
# not inherit the source's white, uneven texture under studio reflections.
source_shell = bpy.data.materials.get('conopy_trim')
if source_shell: solid_material(source_shell, (.88, .59, .035), 0, .84)
metal_trim = bpy.data.materials.get('Metal_trim')
if metal_trim: solid_material(metal_trim, (.105, .12, .13), .62, .38)

# The source placed a large, reflective accessory beside the cab frame that
# read as a horn in the OORO front-quarter render. Remove that pair and add
# compact, neutral rear-view mirrors in their place.
for obj in list(bpy.context.scene.objects):
    if obj.type != 'MESH' or obj.name not in {'defaultMaterial', 'defaultMaterial.001'}: continue
    mats = {m.name for m in obj.data.materials if m}
    bounds = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    lo = Vector([min(v[i] for v in bounds) for i in range(3)])
    hi = Vector([max(v[i] for v in bounds) for i in range(3)])
    center = (lo + hi) / 2
    if center.x > .6 and .3 < center.y < .7 and center.z > 1 and mats & {'Metal_trim', 'Tyres'}:
        bpy.data.objects.remove(obj, do_unlink=True)

mirror_housing = material('Mirror housing satin black', (.018, .02, .022), .18, .44)
mirror_glass = material('Mirror glass neutral', (.19, .22, .23), .6, .26)
mirror_stem = material('Mirror stem anodised steel', (.09, .1, .105), .72, .34)

def rod(name, start, end, radius, mat):
    a, b = Vector(start), Vector(end); direction = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=radius, depth=direction.length, location=(a + b) / 2)
    obj = bpy.context.object; obj.name = name
    obj.rotation_mode = 'QUATERNION'; obj.rotation_quaternion = direction.to_track_quat('Z', 'Y')
    obj.data.materials.append(mat)
    for poly in obj.data.polygons: poly.use_smooth = True
    return obj

for side in [-1, 1]:
    rod(f'Mirror stem {side}', (side*.53, .47, 1.02), (side*.69, .52, 1.13), .012, mirror_stem)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=1, location=(side*.735, .53, 1.145))
    housing = bpy.context.object; housing.name = f'Mirror housing {side}'; housing.scale = (.078, .045, .105)
    housing.data.materials.append(mirror_housing)
    for poly in housing.data.polygons: poly.use_smooth = True
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=1, location=(side*.774, .53, 1.145))
    lens = bpy.context.object; lens.name = f'Mirror glass {side}'; lens.scale = (.018, .034, .075)
    lens.data.materials.append(mirror_glass)
    for poly in lens.data.polygons: poly.use_smooth = True

# Runtime paint swatches tint the neutral body material. Removing the source
# color map prevents pale panels from washing through green, white or custom
# finishes while retaining its authored geometry and normals.
body_material = bpy.data.materials.get('Body_Paint')
if body_material: solid_material(body_material, (.8, .8, .8), .18, .48)

# Source wheel bounds were measured after metre normalization. The rear wheels
# share an axle; the single front wheel is aligned to the fork and mudguard.
wheels = [
    (0, 1.051, .207, .203, .14),
    (-.677, -.858, .172, .151, .106),
    (.678, -.858, .172, .151, .106),
]
vertices, faces = [], []
angular_steps, width_bands = 28, 3
for cx, cy, cz, radius, width in wheels:
    for step in range(angular_steps):
        theta = math.tau * step / angular_steps
        radial_y, radial_z = math.sin(theta), math.cos(theta)
        tangent_y, tangent_z = math.cos(theta), -math.sin(theta)
        for band in range(width_bands):
            band_center = -width / 2 + width * (band + .5) / width_bands
            # Narrow tread bars leave a visible channel between each lug.
            center = Vector((cx + band_center, cy + radial_y * (radius + .001), cz + radial_z * (radius + .001)))
            half_width, half_tangent, half_radial = width / (width_bands * 2) * .82, radius * math.pi / angular_steps * .68, .004
            first = len(vertices)
            for sx, st, sr in [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]:
                point = center + Vector((sx * half_width, 0, 0)) + Vector((0, tangent_y, tangent_z)) * (st * half_tangent) + Vector((0, radial_y, radial_z)) * (sr * half_radial)
                vertices.append(tuple(point))
            faces.extend(tuple(first + i for i in face) for face in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
tread_mesh = bpy.data.meshes.new('Tire circumferential tread detail')
tread_mesh.from_pydata(vertices, [], faces); tread_mesh.materials.append(rubber); tread_mesh.update()
tread = bpy.data.objects.new('Mesh_Tire_Tread_Detail', tread_mesh); bpy.context.collection.objects.link(tread)
tread.location.z = .001  # Lift the outer lugs to meet the source tire ground plane exactly.
for poly in tread_mesh.polygons: poly.use_smooth = False

def rod(name, start, end, radius, mat):
    a, b = Vector(start), Vector(end)
    direction = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=radius, depth=direction.length, location=(a+b)/2)
    obj = bpy.context.object; obj.name = name
    obj.rotation_mode = 'QUATERNION'; obj.rotation_quaternion = direction.to_track_quat('Z', 'Y')
    obj.data.materials.append(mat)
    for poly in obj.data.polygons: poly.use_smooth = True
    return obj

# A simple single-blade wiper follows the windshield rake on its exterior face.
# In this normalized model the glass rises toward the rear as Y decreases.
def glass_y(z): return .826 - (z - .844) * (.322 / .616) + .008
arm_start = (.16, glass_y(.91), .91)
pivot = (.11, glass_y(.99), .99)
blade_left = (-.25, glass_y(.99), .99)
blade_right = (.40, glass_y(.99), .99)
rod('Mesh_Windshield_Wiper_Arm', arm_start, pivot, .008, wiper_mat)
rod('Mesh_Windshield_Wiper_Blade', blade_left, blade_right, .009, wiper_mat)
bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=.014, location=pivot)
bpy.context.object.name = 'Mesh_Windshield_Wiper_Pivot'; bpy.context.object.data.materials.append(wiper_mat)

# Use the requested descriptive slot names in addition to the stable public
# aliases already consumed by the homepage and Studio runtime.
aliases = {
    'Body_Paint': 'Mesh_Body_Paint',
    'Canopy_Roof': 'Mesh_Canopy_Roof',
    'Glass_Windshield': 'Mesh_Windshield_Glass',
    'Screen_Passenger_Display': 'Mesh_Screen_Display',
    'Slot_Roof_Branding': 'Mesh_Roof_Topper',
    'Slot_Rear_Panel': 'Mesh_Rear_Panel',
}
for old, new in aliases.items():
    obj = bpy.data.objects.get(old)
    if obj: obj.name = new

def join_meshes(objects, name):
    objects = [obj for obj in objects if obj and obj.type == 'MESH']
    if not objects: return None
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    result = bpy.context.object; result.name = name; result.data.name = name
    return result

side = join_meshes([bpy.data.objects.get('Slot_Side_Left'), bpy.data.objects.get('Slot_Side_Right')], 'Mesh_Side_Panels')
# Preserve functional paint, canopy, glass, and ad meshes as isolated slots;
# consolidate the remaining authored trim/seats/wheels/hardware into one
# multi-material node for a clean artist-facing GLB structure.
protected = {'Mesh_Body_Paint', 'Mesh_Canopy_Roof', 'Mesh_Windshield_Glass', 'Glass_Windows',
             'Mesh_Screen_Display', 'Mesh_Roof_Topper', 'Mesh_Rear_Panel', 'Mesh_Side_Panels'}
trim = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.name not in protected]
join_meshes(trim, 'Mesh_Trim_Chrome_Rubber')

# Keep the authored geometry centered and grounded; the detail additions stay
# inside the source vehicle's existing 2.65 m height / 2.65 m length envelope.
scene = bpy.context.scene
scene['sourceModel'] = 'Autorickshaw1 — IanWhittaker'
scene['license'] = 'CC-BY-4.0'
scene['modifications'] = 'modified by OORO: normalized original artist vehicle, green-compatible solid paint, taut yellow canopy material, compact paired rear-view mirrors replacing a protruding source accessory, tire tread lugs, windshield wiper, display and branding slots; no manufacturer marks.'
bpy.ops.export_scene.gltf(filepath=destination, export_format='GLB', export_extras=True,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
    export_draco_position_quantization=14, export_draco_texcoord_quantization=12)

# Preserve the upstream license/source metadata along with OORO's additions.
def read_glb(path):
    raw = Path(path).read_bytes(); length = struct.unpack_from('<I', raw, 12)[0]
    return raw, json.loads(raw[20:20+length]), raw[20+length:]
original_raw, original_doc, _ = read_glb(source)
raw, doc, tail = read_glb(destination)
doc['asset']['extras'] = original_doc.get('asset', {}).get('extras', {})
doc['asset']['copyright'] = doc['asset']['extras'].get('author', 'IanWhittaker') + ' — CC-BY-4.0; modified by OORO; see /models/CREDITS.md'
doc['asset']['extras']['ooroModifications'] = scene.get('modifications')
encoded = json.dumps(doc, separators=(',', ':')).encode(); encoded += b' ' * (-len(encoded) % 4)
Path(destination).write_bytes(struct.pack('<III', 0x46546c67, 2, 20+len(encoded)+len(tail)) + struct.pack('<II', len(encoded), 0x4e4f534a) + encoded + tail)
print('EXPORTED', destination)
