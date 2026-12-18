/** Small binary glTF fixture: named surfaces and metre-scale bounds, not a visual asset. */
export function studioModelFixture(includeSurfaces = true, canonical = false): Buffer {
  const vertices = new Float32Array([-.5, -.5, -.5, .5, -.5, -.5, .5, .5, -.5, -.5, .5, -.5, -.5, -.5, .5, .5, -.5, .5, .5, .5, .5, -.5, .5, .5]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  const indices = new Uint16Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]);
  const binary = Buffer.concat([Buffer.from(vertices.buffer), Buffer.from(uv.buffer), Buffer.from(indices.buffer)]);
  const names = canonical ? ["Body_Paint", "Canopy_Roof", "Glass_Windshield", "Glass_Windows", "Screen_Passenger_Display", "Slot_Rear_Panel", "Slot_Roof_Branding", "Slot_Side_Left", "Slot_Side_Right"] : includeSurfaces ? ["Body", "Mesh_Screen_Interior", "Mesh_Auto_Back", "Mesh_Auto_Roof", "Mesh_Auto_Side_L", "Mesh_Auto_Side_R"] : ["Body"];
  const document = {
    asset: { version: "2.0", generator: "OORO integration test" }, scene: 0,
    scenes: [{ nodes: names.map((_, i) => i) }],
    nodes: names.map((name, i) => ({ name, mesh: i, translation: [0, 1, 0], scale: i === 0 ? [1.3, 2, 2.8] : [.5, .3, .02] })),
    meshes: names.map(name => ({ name, primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] })),
    materials: [{ name: "Paint_Body", pbrMetallicRoughness: { baseColorFactor: [.1, .3, .2, 1], metallicFactor: .2, roughnessFactor: .5 } }],
    buffers: [{ byteLength: binary.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: vertices.byteLength }, { buffer: 0, byteOffset: vertices.byteLength, byteLength: uv.byteLength }, { buffer: 0, byteOffset: vertices.byteLength + uv.byteLength, byteLength: indices.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-.5, -.5, -.5], max: [.5, .5, .5] }, { bufferView: 1, componentType: 5126, count: 8, type: "VEC2" }, { bufferView: 2, componentType: 5123, count: indices.length, type: "SCALAR" }],
  };
  const json = Buffer.from(JSON.stringify(document));
  const jsonPadded = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(12); header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + jsonPadded.length + binary.length, 8);
  const jsonHeader = Buffer.alloc(8); jsonHeader.writeUInt32LE(jsonPadded.length, 0); jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8); binHeader.writeUInt32LE(binary.length, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, binary]);
}
