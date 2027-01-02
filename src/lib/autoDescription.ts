export function detectAttachmentType(
  file: Pick<File, "name" | "type">
): "document" | "image" | "video" | "audio" {
  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic|svg)$/.test(name)) {
    return "image";
  }
  if (mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/.test(name)) {
    return "video";
  }
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|aac|flac)$/.test(name)) {
    return "audio";
  }
  return "document";
}

export function generateLibraryDescription(params: {
  title: string;
  materialType: "document" | "image" | "text" | "video" | "audio";
  files?: { name: string; type: string }[];
  audience: "everyone" | "targeted";
  schoolCodes?: string[];
  departmentCodes?: string[];
  levels?: string[];
}): string {
  const cleanTitle = params.title.trim() || "this study material";
  const fileList = params.files ?? [];

  let contentSummary = "";
  if (params.materialType === "text") {
    contentSummary = `Written study note for ${cleanTitle}`;
  } else if (fileList.length === 0) {
    const labelMap = {
      document: "Document resource",
      image: "Image study resource",
      video: "Video lecture resource",
      audio: "Audio lecture resource",
    };
    contentSummary = `${labelMap[params.materialType]} for ${cleanTitle}`;
  } else if (fileList.length === 1) {
    const kind = detectAttachmentType(fileList[0]);
    const singular =
      kind === "image"
        ? "image"
        : kind === "video"
          ? "video"
          : kind === "audio"
            ? "audio file"
            : "document";
    contentSummary = `Includes 1 ${singular} (${fileList[0].name}) covering ${cleanTitle}`;
  } else {
    const counts = { document: 0, image: 0, video: 0, audio: 0 };
    for (const f of fileList) {
      counts[detectAttachmentType(f)] += 1;
    }
    const parts: string[] = [];
    if (counts.document)
      parts.push(`${counts.document} ${counts.document === 1 ? "document" : "documents"}`);
    if (counts.image)
      parts.push(`${counts.image} ${counts.image === 1 ? "image" : "images"}`);
    if (counts.video)
      parts.push(`${counts.video} ${counts.video === 1 ? "video" : "videos"}`);
    if (counts.audio)
      parts.push(`${counts.audio} ${counts.audio === 1 ? "audio file" : "audio files"}`);
    contentSummary = `Material pack with ${parts.join(", ")} for ${cleanTitle}`;
  }

  if (params.audience === "everyone") {
    return `${contentSummary}. Available to all FUTIA students.`;
  }

  const targetParts: string[] = [];
  if (params.schoolCodes?.length) targetParts.push(params.schoolCodes.join(", "));
  if (params.departmentCodes?.length)
    targetParts.push(params.departmentCodes.join(", "));
  if (params.levels?.length)
    targetParts.push(params.levels.map((l) => `${l}L`).join(", "));

  if (targetParts.length === 0) {
    return `${contentSummary}. Prepared for FUTIA students.`;
  }
  return `${contentSummary}. Targeted for ${targetParts.join(" · ")}.`;
}
