export const PROFILE_PICTURE_BUCKET = "profile-images";
export const MAX_PROFILE_PICTURE_BYTES = 5 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function readProfilePicture(value: FormDataEntryValue | null): Promise<
  | { bytes: Buffer; contentType: "image/jpeg" | "image/png" | "image/webp" }
  | { error: string }
> {
  if (!(value instanceof File) || value.size === 0) {
    return { error: "Choose an image to upload." };
  }
  if (value.size > MAX_PROFILE_PICTURE_BYTES) {
    return { error: "The image must be 5 MB or smaller." };
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(value.type)) {
    return { error: "Choose a JPEG, PNG, or WebP image." };
  }

  const bytes = Buffer.from(await value.arrayBuffer());
  const matchesType = value.type === "image/jpeg"
    ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : value.type === "image/png"
    ? bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
    : bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";

  if (!matchesType) return { error: "The selected file is not a valid image of the declared type." };
  return { bytes, contentType: value.type as "image/jpeg" | "image/png" | "image/webp" };
}
