"use client";

import { useState, useTransition } from "react";
import { Camera, UserRound } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { uploadLguProfilePicture } from "./profile-picture-actions";

export default function LguProfilePicture({
  initialUrl,
  disabled,
}: {
  initialUrl: string | null;
  disabled: boolean;
}) {
  const router = useRouter();
  const [pictureUrl, setPictureUrl] = useState(initialUrl);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();

  function upload(file: File | undefined) {
    if (!file) return;
    setError("");
    setNotice("");
    const formData = new FormData();
    formData.set("photo", file);

    startTransition(async () => {
      const result = await uploadLguProfilePicture(formData);
      if (result.error) { setError(result.error); return; }
      if (result.url) setPictureUrl(result.url);
      setNotice(result.warning ?? "LGU profile picture updated.");
      if (!result.warning) router.refresh();
    });
  }

  return (
    <section className="admin-info-card admin-lgu-profile-card">
      <div className="admin-lgu-profile-preview">
        <span className={`admin-avatar admin-avatar-lg${pictureUrl ? " admin-avatar-photo" : ""}`}>
          {pictureUrl ? <Image src={pictureUrl} alt="" width={72} height={72} /> : <UserRound size={18} />}
        </span>
        <div>
          <h2>LGU profile picture</h2>
          <p className="admin-muted">Upload a JPEG, PNG, or WebP image up to 5 MB.</p>
        </div>
      </div>
      <label className="admin-btn-secondary admin-profile-picture-label">
        <Camera size={14} /> {pending ? "Uploading…" : pictureUrl ? "Replace picture" : "Add picture"}
        <input
          className="profile-picture-file-input"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={disabled || pending}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            upload(file);
          }}
        />
      </label>
      {disabled && <p className="admin-form-error" role="status">Configure Supabase service access to upload a picture.</p>}
      {error && <p className="admin-form-error" role="alert">{error}</p>}
      {notice && <p className="admin-muted" role="status">{notice}</p>}
    </section>
  );
}
