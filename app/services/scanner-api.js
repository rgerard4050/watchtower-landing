export async function scanMaterial(imageBase64, mediaType = "image/jpeg", { accessToken, captureId } = {}) {
    if (!accessToken || !captureId) {
        throw new Error("A signed-in Resident session and capture ID are required.");
    }

    const response = await fetch("/api/scan", {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "Accept": "application/json"
        },
        body: JSON.stringify({
            imageBase64,
            mediaType,
            captureId
        })
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
        throw new Error(data?.error?.message || "Scanner request failed.");
    }
    if (!data || typeof data.summary !== "string" || !Array.isArray(data.items_seen)) {
        throw new Error("Scanner returned an incomplete result.");
    }
    return data;
}