"""Blender 4.5: prepare the credited source vehicles without replacing their geometry.
Usage: blender -b --threads 2 --python scripts/studio/prepare-vehicles.py -- auto|cab input.glb output.glb
Source IDs, attribution and modifications are recorded in public/models/CREDITS.md.
"""
import bpy, bmesh, math, sys, json, struct
from pathlib import Path
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

kind, source, destination = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
points = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
lo = Vector([min(p[i] for p in points) for i in range(3)])
hi = Vector([max(p[i] for p in points) for i in range(3)])
scale = (3.85 if kind == 'cab' else 2.65) / (hi.y - lo.y)
normalise = Matrix.Rotation(math.pi if kind == 'cab' else 0, 4, 'Z') @ Matrix.Scale(scale, 4) @ Matrix.Translation(Vector((-(hi.x+lo.x)/2, -(hi.y+lo.y)/2, -lo.z)))
worlds = {o: o.matrix_world.copy() for o in meshes}
for o in meshes:
    o.data = o.data.copy()
    o.data.transform(normalise @ worlds[o])
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
for o in list(bpy.context.scene.objects):
    if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)

def mat(name, color, metal=0, rough=.5, alpha=1):
    m = bpy.data.materials.new(name); m.use_nodes = True
    bs = m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (*color, alpha)
    bs.inputs['Metallic'].default_value = metal
    bs.inputs['Roughness'].default_value = rough
    bs.inputs['Alpha'].default_value = alpha
    if alpha < 1: m.surface_render_method = 'DITHERED'
    return m

def join(objects, name):
    objects = [o for o in objects if len(o.data.polygons)]
    if not objects: raise ValueError('No source geometry for '+name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join(); result = bpy.context.object
    result.name = name; result.data.name = name
    return result

def partition(obj, predicate, name):
    clone = obj.copy(); clone.data = obj.data.copy(); bpy.context.collection.objects.link(clone)
    for target, keep in [(clone, True), (obj, False)]:
        bm = bmesh.new(); bm.from_mesh(target.data)
        remove = [f for f in bm.faces if bool(predicate(f.calc_center_median(), f.normal)) != keep]
        bmesh.ops.delete(bm, geom=remove, context='FACES'); bm.to_mesh(target.data); bm.free()
    clone.name = name
    return clone

if kind == 'cab':
    painted = [o for o in meshes if any('Pearl_Ablaze' in m.name for m in o.data.materials if m)]
    body = join(painted, 'Body_Paint')
    roof = partition(body, lambda p,n: p.z > 1.35 and n.z > .45, 'Canopy_Roof')
    glass = join([o for o in list(bpy.context.scene.objects) if o.type == 'MESH' and any('PARTS_GLASS_MAT' in m.name for m in o.data.materials if m)], 'Glass_Windows')
    partition(glass, lambda p,n: p.y > .4, 'Glass_Windshield')
    for m in body.data.materials:
        m.name = 'Body_Paint'
        bs = m.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Base Color'].default_value = (.4,.4,.4,1)
    for m in bpy.data.materials:
        if 'Philippine_License' in m.name:
            bs = m.node_tree.nodes.get('Principled BSDF')
            for link in list(m.node_tree.links):
                if link.to_socket == bs.inputs['Base Color']: m.node_tree.links.remove(link)
            bs.inputs['Base Color'].default_value = (.7,.7,.66,1)
else:
    body = join([o for o in meshes if any(m and m.name == 'body' for m in o.data.materials)], 'Body_Paint')
    roof = join([o for o in list(bpy.context.scene.objects) if o.type == 'MESH' and any(m and m.name == 'Canopy' for m in o.data.materials)], 'Canopy_Roof')
    glass = join([o for o in list(bpy.context.scene.objects) if o.type == 'MESH' and any(m and m.name == 'Windscreens' for m in o.data.materials)], 'Glass_Windows')
    partition(glass, lambda p,n: p.y > .3, 'Glass_Windshield')
    # Retain artist-authored seams/shape; smooth normals do not fabricate detail.
    for m in body.data.materials: m.name = 'Body_Paint'
    canopy_material = mat('Canopy woven yellow', (.66,.42,.018), 0, .88)
    roof.data.materials.clear(); roof.data.materials.append(canopy_material)

# Original mesh normals and sharp edges are retained. Calibrate untextured
# interiors/rubber so automotive parts do not inherit bright metallic defaults.
for material in bpy.data.materials:
    if not material.use_nodes: continue
    name = material.name.lower()
    interior = 'swift_interior' in name if kind == 'cab' else name in ['upholstery', 'tyres']
    if interior:
        bs = material.node_tree.nodes.get('Principled BSDF')
        for link in list(material.node_tree.links):
            if link.to_socket in [bs.inputs['Base Color'], bs.inputs['Metallic'], bs.inputs['Roughness']]: material.node_tree.links.remove(link)
        bs.inputs['Base Color'].default_value = (.014,.016,.018,1)
        bs.inputs['Metallic'].default_value = 0
        bs.inputs['Roughness'].default_value = .85

black = mat('OORO anodised housing', (.009,.01,.012), .65, .28)
chrome = mat('Mount brushed aluminium', (.32,.34,.35), .9, .22)
lcd = mat('LCD idle black', (.002,.002,.002), 0, .16)
clear = mat('Unprinted wrap', (1,1,1), 0, .5, 0)

def box(name, position, dimensions, material, bevel=.015):
    bpy.ops.mesh.primitive_cube_add(size=1, location=position)
    o = bpy.context.object; o.name = name; o.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.data.materials.append(material)
    if bevel:
        mod=o.modifiers.new('Machined radius','BEVEL'); mod.width=bevel; mod.segments=4
        bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in o.data.polygons: p.use_smooth=True
    return o

def plane(name, origin, u, v, material, subdivisions=1, project=None):
    origin,u,v=Vector(origin),Vector(u),Vector(v)
    vertices=[]; faces=[]; hits=[]
    for row in range(subdivisions+1):
        for col in range(subdivisions+1):
            point=origin+u*(col/subdivisions-.5)+v*(row/subdivisions-.5)
            hit_valid = True
            if project:
                tree,direction=project
                hit,normal,_,_=tree.ray_cast(point,Vector(direction),3)
                if hit is not None: point=hit+normal*.004
                else: hit_valid = False
            vertices.append(point); hits.append(hit_valid)
    for row in range(subdivisions):
        for col in range(subdivisions):
            a=row*(subdivisions+1)+col
            face=(a,a+1,a+subdivisions+2,a+subdivisions+1)
            if all(hits[i] for i in face): faces.append(face)
    if not faces: raise ValueError("No valid surface projection for "+name)
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(vertices,[],faces);mesh.update()
    uv=mesh.uv_layers.new(name='UVMap')
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            vi=mesh.loops[li].vertex_index
            uv.data[li].uv=(vi%(subdivisions+1)/subdivisions, vi//(subdivisions+1)/subdivisions)
    o=bpy.data.objects.new(name,mesh);bpy.context.collection.objects.link(o);mesh.materials.append(material)
    o['artworkAspect']=u.length/v.length
    return o

def tree(obj):
    obj.data.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co for v in obj.data.vertices],[tuple(t.vertices) for t in obj.data.loop_triangles],all_triangles=True)

screen_x = -.38 if kind == 'cab' else 0
screen_z = 1.2
screen_y = -.54 if kind == 'cab' else -.33
box('OORO passenger display bezel',(screen_x,screen_y,screen_z),(.44,.036,.27),black,.012)
box('OORO passenger mount',(screen_x,screen_y+.055,1.08),(.045,.09,.18),chrome,.008)
plane('Screen_Passenger_Display',(screen_x,screen_y-.021,screen_z),(.398,0,0),(0,0,.224),lcd)
bodytree=tree(body)
if kind == 'cab':
    plane('Slot_Rear_Panel',(0,-2.15,.82),(1.03,0,0),(0,0,.24),clear,12,(bodytree,(0,1,0)))
    roof_hit = tree(roof).ray_cast(Vector((0,-.05,3)), Vector((0,0,-1)), 3)[0]
    if roof_hit is None: raise ValueError('Cab topper has no roof contact')
    topper_z = roof_hit.z + .085
    box('Taxi roof topper',(0,-.05,topper_z),(.68,.17,.18),black,.025)
    plane('Slot_Roof_Branding',(0,-.139,topper_z),(.62,0,0),(0,0,.125),clear)
    half_width, side_z, side_y, side_length = 1.15,.79,.02,1.4
else:
    box('Rear advertising panel frame',(0,-.98,.55),(.76,.025,.24),black,.008)
    plane('Slot_Rear_Panel',(0,-.996,.55),(.72,0,0),(0,0,.20),clear)
    roof_hit = tree(roof).ray_cast(Vector((0,-.25,3)), Vector((0,0,-1)), 3)[0]
    if roof_hit is None: raise ValueError('Auto topper has no roof contact')
    topper_z = roof_hit.z + .085
    box('Auto roof topper',(0,-.25,topper_z),(.52,.14,.18),black,.018)
    plane('Slot_Roof_Branding',(0,-.325,topper_z),(.46,0,0),(0,0,.125),clear)
    half_width, side_z, side_y, side_length = .64,.51,-.42,.48
for side in [-1,1]:
    if kind == 'auto':
        box('Side advertising panel frame '+str(side),(side*half_width,side_y,side_z),(.022,side_length,.21),black,.006)
        plane('Slot_Side_Left' if side == -1 else 'Slot_Side_Right',(side*(half_width+.013),side_y,side_z),(0,side*(side_length-.03),0),(0,0,.18),clear)
    else:
        plane('Slot_Side_Left' if side == -1 else 'Slot_Side_Right',(side*half_width,side_y,side_z),(0,side*side_length,0),(0,0,.25),clear,12,(bodytree,(-side,0,0)))

# Bake transforms before export; all ad zones preserve explicit 0..1 UVs.
for o in list(bpy.context.scene.objects):
    if o.type != 'MESH': continue
    bpy.context.view_layer.objects.active=o
    o.select_set(True)
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    o.select_set(False)
# Preserve attribution in the GLB as well as the distributable credits document.
bpy.context.scene['sourceModel'] = 'Suzuki Swift — Casacade Models' if kind == 'cab' else 'Autorickshaw1 — IanWhittaker'
bpy.context.scene['license'] = 'CC-BY-4.0'
bpy.context.scene['modifications'] = 'Metre scale; axis alignment; OORO display, mount and branding UV overlays; paint and glass material slots; Draco compression.'
bpy.ops.export_scene.gltf(filepath=destination,export_format='GLB',export_extras=True,export_draco_mesh_compression_enable=True,export_draco_mesh_compression_level=6,export_draco_position_quantization=14,export_draco_texcoord_quantization=12)
# Keep source attribution embedded after Blender rewrites the glTF asset header.
raw = Path(destination).read_bytes()
length = struct.unpack_from('<I', raw, 12)[0]
document = json.loads(raw[20:20+length])
source_bytes = Path(source).read_bytes()
source_length = struct.unpack_from('<I', source_bytes, 12)[0]
source_asset = json.loads(source_bytes[20:20+source_length])['asset']
document['asset']['extras'] = source_asset.get('extras', {})
document['asset']['copyright'] = document['asset']['extras'].get('author', '') + ' — CC-BY-4.0; modified by OORO; see /models/CREDITS.md'
encoded = json.dumps(document, separators=(',', ':')).encode()
encoded += b' ' * (-len(encoded) % 4)
tail = raw[20+length:]
Path(destination).write_bytes(struct.pack('<III', 0x46546c67, 2, 20+len(encoded)+len(tail)) + struct.pack('<II', len(encoded), 0x4e4f534a) + encoded + tail)
print('EXPORTED',destination)
