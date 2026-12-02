const digest = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)), byte => byte.toString(16).padStart(2, '0')).join('');
function base64(bytes: Uint8Array) {
    let binary = '';
    for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
    return btoa(binary);
}
export async function uploadPacket(source: string, packet: unknown, send: (body: unknown) => Promise<{uploadId: string}>, options: {uploadId?: string; onProgress?: (done: number, total: number, uploadId: string) => void} = {}) {
    const bytes = new TextEncoder().encode(JSON.stringify(packet));
    const bundleSha256 = await digest(bytes), totalChunks = Math.ceil(bytes.length / 65536);
    let uploadId = options.uploadId;
    for (let index = 0; index < totalChunks; index++) {
        const chunk = bytes.subarray(index * 65536, (index + 1) * 65536);
        const result = await send({
            uploadId, name: `${source}-reviewed-history.json`, bundleSha256,
            totalBytes: bytes.length, totalChunks, index, chunkSha256: await digest(chunk), base64: base64(chunk),
        });
        uploadId = result.uploadId;
        options.onProgress?.(index + 1, totalChunks, uploadId);
    }
    return uploadId!;
}
