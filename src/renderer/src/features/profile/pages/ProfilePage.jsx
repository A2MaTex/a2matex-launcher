import { useEffect, useState } from "react";
import Input from "@components/common/Input";
import Button from "@components/common/Button";
import { profileApi } from "../api/profileApi";
import AvatarUpload from "../components/AvatarUpload";
import styles from "./ProfilePage.module.css";

import {
  BsPersonBadge,
  BsCheckCircleFill,
  BsPatchCheckFill,
  BsGlobe2,
  BsGithub,
  BsTwitterX,
  BsLinkedin,
  BsInstagram,
  BsCameraFill,
  BsTrash3,
} from "react-icons/bs";
import {
  FiPhone,
  FiCalendar,
  FiMapPin,
  FiUser,
  FiMail,
  FiAlignLeft,
  FiRefreshCw,
  FiSave,
  FiLock,
} from "react-icons/fi";
import { MdOutlineAccountBalanceWallet } from "react-icons/md";
import { userApi } from "@/common/api/user/userApi";
import { staticApi } from "@/common/api/static/staticApi";
import { Avatar } from "../../../common/components/common/Avatar";
import { cacheImage } from "@/lib/cache";
import { useAuthStore } from "@/features/auth/store/authStore";

/* ── helpers ─────────────────────────────────────────────────── */
const GENDER_OPTIONS = ["Male", "Female", "Other", "Prefer not to say"];

const SOCIAL_FIELDS = [
  {
    key: "website",
    label: "PERSONAL WEBSITE / PORTFOLIO",
    icon: <BsGlobe2 size={13} />,
  },
  {
    key: "github",
    label: "GITHUB DEVELOPER REPO",
    icon: <BsGithub size={13} />,
  },
  { key: "twitter", label: "TWITTER / X FEED", icon: <BsTwitterX size={13} /> },
  {
    key: "linkedin",
    label: "LINKEDIN NETWORK",
    icon: <BsLinkedin size={13} />,
  },
  { key: "instagram", label: "INSTAGRAM", icon: <BsInstagram size={13} /> },
];

const EMPTY_PROFILE = {
  fullName: "",
  email: "",
  phone: "",
  birthday: "",
  gender: "",
  address: "",
  bio: "",
  website: "",
  github: "",
  twitter: "",
  linkedin: "",
  instagram: "",
  avatarStaticId: null,
  balance: 0,
  createdAt: null,
  roles: [],
};

/* ── component ───────────────────────────────────────────────── */
const ProfilePage = () => {
  const initProfile = { ...EMPTY_PROFILE, ...useAuthStore((s) => s.user) };

  const [profile, setProfile] = useState(initProfile);
  const [avatar, setAvatar] = useState();
  const [form, setForm] = useState(initProfile);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null); // { msg, type }
  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState(null); // local data-URL before save

  const showToast = (msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };

  /* field change */
  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
  };

  const handleGender = (val) => setForm((f) => ({ ...f, gender: val }));

  /* discard */
  const handleDiscard = () => {
    setForm({ ...profile });
    setAvatarPreview(null);
  };

  /* save profile */
  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
        fullName: form.fullName || null,
        avatarStaticId: form.avatarStaticId || null,
        bio: form.bio || null,
        website: form.website || null,
        twitter: form.twitter || null,
        linkedin: form.linkedin || null,
        github: form.github || null,
        instagram: form.instagram || null,
        gender: form.gender || null,
        birthday: form.birthday ? new Date(form.birthday) : null,
        address: form.address || null,
        phone: form.phone || null,
        email: form.email || null,
      };
      await profileApi.updateMyProfile(payload);
      setProfile({ ...form });
      setAvatarPreview(null); // preview now committed — clear so server URL takes over

      if (!!payload.avatarStaticId) {
        const ava = await staticApi.getImageById({
          imageId: payload.avatarStaticId,
        });
        setAvatar(ava.data);
        cacheImage(profile.id, ava.data);
      }

      showToast("Cập nhật thông tin thành công!");
    } catch (err) {
      const msg = err?.response?.data?.message || "Cập nhật thất bại.";
      showToast(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  /* avatar upload done */
  const handleAvatarDone = (staticId, previewUrl) => {
    setForm((f) => ({ ...f, avatarStaticId: staticId }));
    setAvatarPreview(previewUrl);
    setShowAvatarModal(false);
    showToast("Ảnh đã sẵn sàng — nhấn Save để lưu.");
  };

  /* delete avatar */
  const handleDeleteAvatar = () => {
    setForm((f) => ({ ...f, avatarStaticId: null }));
    setAvatarPreview(null);
  };

  /* bio char count */
  const bioLen = (form.bio || "").length;

  /* role badge */
  const roleName = profile.roles?.[0]?.name ?? "CUSTOMER";

  /* join date */
  const joinedDate = profile.createdAt
    ? new Date(profile.createdAt).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

  const loadProfile = async () => {
    try {
      setLoading(true);
      const myProfile = await userApi.getMyProfile();

      const merged = { ...initProfile, ...myProfile.user };
      setProfile(merged);
      setForm(merged);
      setAvatar(myProfile.imgBlob);
    } catch (error) {
      console.error(error);

      showToast("Không thể tải thông tin tài khoản.", "error");
    } finally {
      setLoading(false);
    }
  };

  /* load */
  useEffect(() => {
    loadProfile();
  }, []);

  if (loading) {
    return (
      <div className={styles.loadingWrap}>
        <FiRefreshCw className={styles.spinIcon} size={28} />
        <span>Loading profile…</span>
      </div>
    );
  }

  return (
    <>
      <div className={styles.page}>
        {/* ── Toast ── */}
        {toast && (
          <div className={`${styles.toast} ${styles[`toast_${toast.type}`]}`}>
            {toast.type === "success" ? (
              <BsCheckCircleFill size={14} />
            ) : (
              <FiLock size={14} />
            )}
            {toast.msg}
          </div>
        )}

        <div className={styles.inner}>
          {/* ══ Top banner ══════════════════════════════════════ */}
          <div className={styles.banner}>
            {/* Avatar */}
            <div className={styles.avatarWrap}>
              <div className={styles.avatar}>
                {avatarPreview ? (
                  <img
                    src={avatarPreview}
                    alt="avatar"
                    className={styles.avatarImg}
                  />
                ) : form.avatarStaticId ? (
                  <Avatar blob={avatar} />
                ) : (
                  <FiUser size={36} color="#4b5268" />
                )}
              </div>
              <span className={styles.avatarOnline} />
            </div>

            {/* Info */}
            <div className={styles.bannerInfo}>
              <div className={styles.bannerNameRow}>
                <h1 className={styles.bannerName}>{profile.fullName || "—"}</h1>
                <span className={styles.roleBadge}>
                  <BsPatchCheckFill size={11} /> {roleName}
                </span>
              </div>
              <p className={styles.bannerBio}>{profile.bio || "No bio set."}</p>
              <div className={styles.bannerMeta}>
                <span>
                  <FiCalendar size={11} /> Member since {joinedDate}
                </span>
                <button
                  className={styles.metaBtn}
                  onClick={() => setShowAvatarModal(true)}
                >
                  <BsCameraFill size={11} /> Upload New Avatar
                </button>
                <button
                  className={styles.metaBtnDanger}
                  onClick={handleDeleteAvatar}
                  disabled={!form.avatarStaticId && !avatarPreview}
                >
                  <BsTrash3 size={11} /> Delete
                </button>
              </div>
            </div>

            {/* Balance */}
            <div className={styles.balanceCard}>
              <div className={styles.balanceLabel}>
                <MdOutlineAccountBalanceWallet size={14} />
                ACCOUNT BALANCE
              </div>
              <div className={styles.balanceAmount}>
                $
                {(profile.balance ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                })}
                <span className={styles.balanceCurrency}>USD</span>
              </div>
              <p className={styles.balanceFuel}>
                ⚡ Available Fuel: {profile.balance ?? 0} CR
              </p>
              <button className={styles.topUpBtn}>⊕ Top Up / Add Funds</button>
            </div>
          </div>

          {/* ══ Main grid ════════════════════════════════════════ */}
          <div className={styles.mainGrid}>
            {/* ── Left col ─────────────────────────────────────── */}
            <div className={styles.leftCol}>
              <div className={styles.card}>
                <h2 className={styles.cardTitle}>
                  <BsPersonBadge size={16} /> Personal &amp; Contact Credentials
                </h2>

                {/* Row: fullName + email */}
                <div className={styles.formRow}>
                  <Input
                    label="FULL NAME"
                    hint="REQUIRED"
                    name="fullName"
                    value={form.fullName || ""}
                    onChange={handleChange}
                    leftIcon={<FiUser size={14} />}
                    placeholder="Your full name"
                  />
                  <Input
                    label="PRIMARY EMAIL"
                    hint={
                      <span className={styles.verifiedHint}>
                        <BsCheckCircleFill size={11} /> VERIFIED
                      </span>
                    }
                    name="email"
                    type="email"
                    value={form.email || ""}
                    onChange={handleChange}
                    leftIcon={<FiMail size={14} />}
                    placeholder="your@email.com"
                  />
                </div>

                {/* Row: phone + birthday */}
                <div className={styles.formRow}>
                  <Input
                    label="PHONE NUMBER"
                    name="phone"
                    value={form.phone || ""}
                    onChange={handleChange}
                    leftIcon={<FiPhone size={14} />}
                    placeholder="+84 000 000 000"
                  />
                  <Input
                    label="DATE OF BIRTH"
                    hint="MM-DD-YYYY"
                    name="birthday"
                    type="date"
                    value={
                      form.birthday
                        ? new Date(form.birthday).toISOString().slice(0, 10)
                        : ""
                    }
                    onChange={handleChange}
                    leftIcon={<FiCalendar size={14} />}
                  />
                </div>

                {/* Gender */}
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>GENDER IDENTITY</label>
                  <div className={styles.genderRow}>
                    {GENDER_OPTIONS.map((g) => (
                      <label key={g} className={styles.radioLabel}>
                        <span
                          className={`${styles.radioCircle} ${form.gender === g ? styles.radioActive : ""}`}
                          onClick={() => handleGender(g)}
                          role="radio"
                          aria-checked={form.gender === g}
                          tabIndex={0}
                          onKeyDown={(e) =>
                            e.key === "Enter" && handleGender(g)
                          }
                        />
                        {g}
                      </label>
                    ))}
                  </div>
                </div>

                {/* Address */}
                <div className={styles.formGroup}>
                  <Input
                    label="REGISTERED ADDRESS / PHYSICAL STATION"
                    name="address"
                    value={form.address || ""}
                    onChange={handleChange}
                    leftIcon={<FiMapPin size={14} />}
                    placeholder="Street, District, City, Country"
                  />
                </div>

                {/* Bio */}
                <div className={styles.formGroup}>
                  <div className={styles.bioLabelRow}>
                    <label className={styles.fieldLabel}>
                      <FiAlignLeft size={12} /> SYSTEM OPERATOR BIO
                    </label>
                    <span className={styles.bioCount}>{bioLen} / 500</span>
                  </div>
                  <textarea
                    name="bio"
                    className={styles.textarea}
                    value={form.bio || ""}
                    onChange={handleChange}
                    maxLength={500}
                    rows={4}
                    placeholder="Short bio about yourself…"
                  />
                </div>
              </div>
            </div>

            {/* ── Right col ────────────────────────────────────── */}
            <div className={styles.rightCol}>
              {/* Socials */}
              <div className={styles.card}>
                <h2 className={styles.cardTitle}>
                  <BsGlobe2 size={15} /> External Relays &amp; Socials
                  <span className={styles.connectedBadge}>
                    {SOCIAL_FIELDS.filter((f) => form[f.key]).length} CONNECTED
                  </span>
                </h2>
                <div className={styles.socialsGrid}>
                  {SOCIAL_FIELDS.map(({ key, label, icon }) => (
                    <div key={key} className={styles.socialRow}>
                      <span className={styles.socialLabel}>
                        {icon} {label}
                      </span>
                      <input
                        type="url"
                        name={key}
                        value={form[key] || ""}
                        onChange={handleChange}
                        className={styles.socialInput}
                        placeholder="https://"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ══ Footer action bar ════════════════════════════════ */}
          <div className={styles.actionBar}>
            <span className={styles.syncNote}>
              ⚡ All profile metadata synchronized with{" "}
              <a href="#" className={styles.accentLink}>
                A2MaTeX Auth Enclave v4.1
              </a>
            </span>
            <div className={styles.actionBtns}>
              <Button
                variant="ghost"
                onClick={handleDiscard}
                leftIcon={<FiRefreshCw size={14} />}
              >
                Discard Changes
              </Button>
              <Button
                variant="primary"
                onClick={handleSave}
                loading={saving}
                leftIcon={<FiSave size={14} />}
              >
                Save &amp; Update Profile
              </Button>
            </div>
          </div>
        </div>
      </div>
      {showAvatarModal && (
        <AvatarUpload
          onDone={handleAvatarDone}
          onClose={() => setShowAvatarModal(false)}
        />
      )}
    </>
  );
};

export default ProfilePage;
