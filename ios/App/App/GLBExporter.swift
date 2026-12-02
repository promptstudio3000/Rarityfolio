import Foundation
import Metal
import ModelIO
import SceneKit
import UIKit
import simd

/// Pure-Swift USDZ -> glTF 2.0 binary (.glb) converter using Apple's built-in ModelIO.
/// Lets on-device PhotogrammetrySession (.usdz) scans render interactively inside Rarityfolio's
/// cross-platform Three.js 3D viewer on web, Android, macOS, Windows, and iOS.
enum GLBExporter {
    struct Exported {
        let glbURL: URL
        let posterData: Data?
    }

    private struct PrimitiveData {
        var positions: [SIMD3<Float>] = []
        var normals: [SIMD3<Float>] = []
        var uvs: [SIMD2<Float>] = []
        var indices: [UInt32] = []
        var baseColorTextureJPEG: Data?
        var baseColorFactor: [Float] = [0.85, 0.85, 0.88, 1.0]
    }

    static func exportUSDZToGLB(usdzURL: URL, outputURL: URL, maxTextureSide: CGFloat = 1024) -> Exported? {
        return autoreleasepool {
            let asset = MDLAsset(url: usdzURL)
            asset.loadTextures()

            var primitives: [PrimitiveData] = []
            for i in 0..<asset.count {
                collectMeshes(from: asset.object(at: i), parentTransform: matrix_identity_float4x4, out: &primitives, maxTextureSide: maxTextureSide)
            }
            guard !primitives.isEmpty else { return nil }

            guard let glbData = buildGLB(from: primitives) else { return nil }
            do {
                try glbData.write(to: outputURL, options: .atomic)
            } catch {
                return nil
            }
            let poster = renderPoster(usdzURL: usdzURL)
            return Exported(glbURL: outputURL, posterData: poster)
        }
    }

    private static func collectMeshes(from object: MDLObject, parentTransform: simd_float4x4, out: inout [PrimitiveData], maxTextureSide: CGFloat) {
        let local = object.transform?.matrix ?? matrix_identity_float4x4
        let world = simd_mul(parentTransform, local)
        let normalMat = simd_float3x3(
            SIMD3<Float>(world.columns.0.x, world.columns.0.y, world.columns.0.z),
            SIMD3<Float>(world.columns.1.x, world.columns.1.y, world.columns.1.z),
            SIMD3<Float>(world.columns.2.x, world.columns.2.y, world.columns.2.z)
        ).inverse.transpose

        if let mesh = object as? MDLMesh {
            extractMesh(mesh, world: world, normalMat: normalMat, out: &out, maxTextureSide: maxTextureSide)
        }
        for child in object.children.objects {
            collectMeshes(from: child, parentTransform: world, out: &out, maxTextureSide: maxTextureSide)
        }
    }

    private static func extractMesh(_ mesh: MDLMesh, world: simd_float4x4, normalMat: simd_float3x3, out: inout [PrimitiveData], maxTextureSide: CGFloat) {
        guard let posData = mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributePosition, as: .float3),
              mesh.vertexCount > 0 else { return }

        let normData = mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributeNormal, as: .float3)
        let uvData = mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributeTextureCoordinate, as: .float2)

        let count = mesh.vertexCount
        var positions = [SIMD3<Float>]()
        positions.reserveCapacity(count)
        var normals = [SIMD3<Float>]()
        normals.reserveCapacity(count)
        var uvs = [SIMD2<Float>]()
        uvs.reserveCapacity(count)

        let posBase = posData.dataStart
        let posStride = posData.stride
        let normBase = normData?.dataStart
        let normStride = normData?.stride ?? 0
        let uvBase = uvData?.dataStart
        let uvStride = uvData?.stride ?? 0

        for i in 0..<count {
            let p = posBase.advanced(by: i * posStride).assumingMemoryBound(to: SIMD3<Float>.self).pointee
            let wp = simd_mul(world, SIMD4<Float>(p.x, p.y, p.z, 1.0))
            positions.append(SIMD3<Float>(wp.x, wp.y, wp.z))

            if let nb = normBase {
                let n = nb.advanced(by: i * normStride).assumingMemoryBound(to: SIMD3<Float>.self).pointee
                let wn = simd_mul(normalMat, n)
                let len = simd_length(wn)
                normals.append(len > 1e-6 ? wn / len : SIMD3<Float>(0, 1, 0))
            } else {
                normals.append(SIMD3<Float>(0, 1, 0))
            }

            if let ub = uvBase {
                let t = ub.advanced(by: i * uvStride).assumingMemoryBound(to: SIMD2<Float>.self).pointee
                // USD / ModelIO uses bottom-left UV origin; glTF uses top-left
                uvs.append(SIMD2<Float>(t.x, 1.0 - t.y))
            } else {
                uvs.append(SIMD2<Float>(0, 0))
            }
        }

        guard let submeshes = mesh.submeshes as? [MDLSubmesh] else { return }
        for sub in submeshes {
            guard sub.geometryType == .triangles || sub.geometryType == .triangleStrips else { continue }
            let rawIndices = extractIndices(submesh: sub)
            guard rawIndices.count >= 3 else { continue }

            var prim = PrimitiveData()
            prim.positions = positions
            prim.normals = normals
            prim.uvs = uvs
            prim.indices = rawIndices

            if let mat = sub.material, let prop = mat.property(with: .baseColor) {
                // CRITICAL: MDLTexture.imageFromTexture() follows the Objective-C "Get" rule (returns
                // an autoreleased, UNRETAINED CGImage). Must use takeUnretainedValue() — using
                // takeRetainedValue() over-releases the CGImage and crashes with EXC_BAD_ACCESS in
                // objc_autoreleasePoolPop when the detached worker thread exits!
                if let tex = prop.textureSamplerValue?.texture, let cg = tex.imageFromTexture()?.takeUnretainedValue() {
                    prim.baseColorTextureJPEG = encodeTextureJPEG(cg, maxSide: maxTextureSide)
                } else if prop.type == .float3 {
                    let c = prop.float3Value
                    prim.baseColorFactor = [c.x, c.y, c.z, 1.0]
                } else if prop.type == .float4 {
                    let c = prop.float4Value
                    prim.baseColorFactor = [c.x, c.y, c.z, c.w]
                }
            }
            out.append(prim)
        }
    }

    private static func extractIndices(submesh: MDLSubmesh) -> [UInt32] {
        let count = submesh.indexCount
        guard count >= 3 else { return [] }
        let map = submesh.indexBuffer.map()
        let ptr = map.bytes
        var raw = [UInt32]()
        raw.reserveCapacity(count)

        switch submesh.indexType {
        case .uInt16:
            let p = ptr.assumingMemoryBound(to: UInt16.self)
            for i in 0..<count { raw.append(UInt32(p[i])) }
        case .uInt32:
            let p = ptr.assumingMemoryBound(to: UInt32.self)
            for i in 0..<count { raw.append(p[i]) }
        case .uInt8:
            let p = ptr.assumingMemoryBound(to: UInt8.self)
            for i in 0..<count { raw.append(UInt32(p[i])) }
        @unknown default:
            return []
        }

        if submesh.geometryType == .triangleStrips {
            var tris = [UInt32]()
            for i in 0..<(raw.count - 2) {
                if i % 2 == 0 {
                    tris.append(contentsOf: [raw[i], raw[i + 1], raw[i + 2]])
                } else {
                    tris.append(contentsOf: [raw[i], raw[i + 2], raw[i + 1]])
                }
            }
            return tris
        }
        return raw
    }

    private static func encodeTextureJPEG(_ cg: CGImage, maxSide: CGFloat) -> Data? {
        let w = CGFloat(cg.width)
        let h = CGFloat(cg.height)
        let scale = min(1.0, maxSide / max(w, h, 1))
        let tw = max(2, Int((w * scale).rounded()))
        let th = max(2, Int((h * scale).rounded()))
        let img = UIImage(cgImage: cg)
        if scale >= 0.99 {
            return img.jpegData(compressionQuality: 0.82)
        }
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: tw, height: th))
        let resized = renderer.image { _ in img.draw(in: CGRect(x: 0, y: 0, width: tw, height: th)) }
        return resized.jpegData(compressionQuality: 0.82)
    }

    private static func buildGLB(from primitives: [PrimitiveData]) -> Data? {
        var bin = Data()
        var bufferViews = [[String: Any]]()
        var accessors = [[String: Any]]()
        var materials = [[String: Any]]()
        var textures = [[String: Any]]()
        var images = [[String: Any]]()
        var gltfPrimitives = [[String: Any]]()

        func align4() {
            while bin.count % 4 != 0 { bin.append(0) }
        }

        func appendBufferView(_ bytes: Data, target: Int? = nil) -> Int {
            align4()
            let offset = bin.count
            bin.append(bytes)
            var bv: [String: Any] = ["buffer": 0, "byteOffset": offset, "byteLength": bytes.count]
            if let t = target { bv["target"] = t }
            let idx = bufferViews.count
            bufferViews.append(bv)
            return idx
        }

        for prim in primitives {
            // Positions
            var minP = SIMD3<Float>(repeating: Float.greatestFiniteMagnitude)
            var maxP = SIMD3<Float>(repeating: -Float.greatestFiniteMagnitude)
            var posBytes = Data(capacity: prim.positions.count * 12)
            for p in prim.positions {
                minP = simd_min(minP, p)
                maxP = simd_max(maxP, p)
                var x = p.x.bitPattern.littleEndian
                var y = p.y.bitPattern.littleEndian
                var z = p.z.bitPattern.littleEndian
                withUnsafeBytes(of: &x) { posBytes.append(contentsOf: $0) }
                withUnsafeBytes(of: &y) { posBytes.append(contentsOf: $0) }
                withUnsafeBytes(of: &z) { posBytes.append(contentsOf: $0) }
            }
            let posBV = appendBufferView(posBytes, target: 34962)
            let posAcc = accessors.count
            accessors.append([
                "bufferView": posBV,
                "componentType": 5126,
                "count": prim.positions.count,
                "type": "VEC3",
                "min": [minP.x, minP.y, minP.z],
                "max": [maxP.x, maxP.y, maxP.z],
            ])

            // Normals
            var normBytes = Data(capacity: prim.normals.count * 12)
            for n in prim.normals {
                var x = n.x.bitPattern.littleEndian
                var y = n.y.bitPattern.littleEndian
                var z = n.z.bitPattern.littleEndian
                withUnsafeBytes(of: &x) { normBytes.append(contentsOf: $0) }
                withUnsafeBytes(of: &y) { normBytes.append(contentsOf: $0) }
                withUnsafeBytes(of: &z) { normBytes.append(contentsOf: $0) }
            }
            let normBV = appendBufferView(normBytes, target: 34962)
            let normAcc = accessors.count
            accessors.append([
                "bufferView": normBV,
                "componentType": 5126,
                "count": prim.normals.count,
                "type": "VEC3",
            ])

            // UVs
            var uvBytes = Data(capacity: prim.uvs.count * 8)
            for t in prim.uvs {
                var u = t.x.bitPattern.littleEndian
                var v = t.y.bitPattern.littleEndian
                withUnsafeBytes(of: &u) { uvBytes.append(contentsOf: $0) }
                withUnsafeBytes(of: &v) { uvBytes.append(contentsOf: $0) }
            }
            let uvBV = appendBufferView(uvBytes, target: 34962)
            let uvAcc = accessors.count
            accessors.append([
                "bufferView": uvBV,
                "componentType": 5126,
                "count": prim.uvs.count,
                "type": "VEC2",
            ])

            // Indices (UInt32)
            var idxBytes = Data(capacity: prim.indices.count * 4)
            for v in prim.indices {
                var le = v.littleEndian
                withUnsafeBytes(of: &le) { idxBytes.append(contentsOf: $0) }
            }
            let idxBV = appendBufferView(idxBytes, target: 34963)
            let idxAcc = accessors.count
            accessors.append([
                "bufferView": idxBV,
                "componentType": 5125,
                "count": prim.indices.count,
                "type": "SCALAR",
            ])

            // Material + optional embedded JPEG texture
            let matIdx = materials.count
            var pbr: [String: Any] = ["roughnessFactor": 0.72, "metallicFactor": 0.05]
            if let jpeg = prim.baseColorTextureJPEG {
                let imgBV = appendBufferView(jpeg)
                let imgIdx = images.count
                images.append(["bufferView": imgBV, "mimeType": "image/jpeg"])
                let texIdx = textures.count
                textures.append(["source": imgIdx])
                pbr["baseColorTexture"] = ["index": texIdx]
            } else {
                pbr["baseColorFactor"] = prim.baseColorFactor
            }
            materials.append(["pbrMetallicRoughness": pbr, "doubleSided": true])

            gltfPrimitives.append([
                "attributes": ["POSITION": posAcc, "NORMAL": normAcc, "TEXCOORD_0": uvAcc],
                "indices": idxAcc,
                "material": matIdx,
            ])
        }

        align4()
        var root: [String: Any] = [
            "asset": ["version": "2.0", "generator": "Rarityfolio NativeCapture"],
            "scene": 0,
            "scenes": [["nodes": [0]]],
            "nodes": [["mesh": 0]],
            "meshes": [["primitives": gltfPrimitives]],
            "buffers": [["byteLength": bin.count]],
            "bufferViews": bufferViews,
            "accessors": accessors,
            "materials": materials,
        ]
        if !textures.isEmpty { root["textures"] = textures }
        if !images.isEmpty { root["images"] = images }

        guard var jsonData = try? JSONSerialization.data(withJSONObject: root) else { return nil }
        while jsonData.count % 4 != 0 { jsonData.append(0x20) } // space padding required by GLB spec

        let totalLength = UInt32(12 + 8 + jsonData.count + 8 + bin.count)
        var out = Data(capacity: Int(totalLength))
        func appendU32(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { out.append(contentsOf: $0) }
        }
        appendU32(0x46546C67) // 'glTF'
        appendU32(2)          // version 2
        appendU32(totalLength)
        appendU32(UInt32(jsonData.count))
        appendU32(0x4E4F534A) // 'JSON'
        out.append(jsonData)
        appendU32(UInt32(bin.count))
        appendU32(0x004E4942) // 'BIN\0'
        out.append(bin)
        return out
    }

    private static func renderPoster(usdzURL: URL) -> Data? {
        return autoreleasepool {
            guard let device = MTLCreateSystemDefaultDevice(),
                  let scene = try? SCNScene(url: usdzURL, options: nil) else { return nil }
            let renderer = SCNRenderer(device: device, options: nil)
            renderer.scene = scene
            renderer.autoenablesDefaultLighting = true
            let img = renderer.snapshot(atTime: 0, with: CGSize(width: 640, height: 640), antialiasingMode: .multisampling4X)
            return img.jpegData(compressionQuality: 0.82)
        }
    }
}
