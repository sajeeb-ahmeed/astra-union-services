import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, fieldErrors, items } from "./api.js";
import { choose, t, tx, useLanguage } from "./i18n.js";
import { CitizenPhoto } from "./CitizenDetailsFields.js";
import {
  GeographyFields,
  emptyGeography,
  geographyNames,
  geographyPayload,
  readGeography,
  type GeographyValue,
} from "./GeographyFields.js";
import { formatDate, localDigits } from "./ui/fmt.js";
import { useModalFocusTrap } from "./ui/useModalFocusTrap.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { CitizenDocumentsVault } from "./CitizenDocumentsVault.js";
import { SignInIdentifiers } from "./SignInIdentifiers.js";
import "./citizen-prottoyon-profile.css";

type ProfileTab = "general" | "present" | "permanent" | "education" | "work";

const RELIGION_LABELS: Record<string, { bn: string; en: string }> = {
  islam: { bn: "ইসলাম", en: "Islam" },
  hindu: { bn: "হিন্দু", en: "Hinduism" },
  christian: { bn: "খ্রিস্টান", en: "Christianity" },
  buddhist: { bn: "বৌদ্ধ", en: "Buddhism" },
  other: { bn: "অন্যান্য", en: "Other" },
};

const GENDER_LABELS: Record<string, { bn: string; en: string }> = {
  male: { bn: "পুরুষ", en: "Male" },
  female: { bn: "মহিলা", en: "Female" },
  other: { bn: "তৃতীয় লিঙ্গ", en: "Third gender" },
};

const ADDRESS_TYPE_LABELS: Record<string, { bn: string; en: string }> = {
  UNION: { bn: "ইউনিয়ন", en: "Union" },
  MUNICIPALITY: { bn: "পৌরসভা", en: "Municipality" },
  CITY_CORPORATION: { bn: "সিটি কর্পোরেশন", en: "City corporation" },
};

const OWNERSHIP_LABELS: Record<string, { bn: string; en: string }> = {
  owner: { bn: "বাড়ির মালিক", en: "House owner" },
  tenant: { bn: "ভাড়াটিয়া", en: "Tenant" },
};

export function CitizenProttoyonProfile({
  session,
  profile,
  ownCitizen,
  details,
  onProfileSaved,
  onCitizenSaved,
  onOpenPermanentChange,
}: {
  session: any;
  profile: any;
  ownCitizen: any;
  details: any;
  onProfileSaved: (saved: any) => void;
  onCitizenSaved: (updated: any) => void;
  onOpenPermanentChange: () => void;
}) {
  const [language] = useLanguage();
  const [tab, setTab] = useState<ProfileTab>("general");
  const [modal, setModal] = useState<"general" | "present" | "education" | "work" | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(modal !== null, modalRef, () => setModal(null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Geography human-readable labels for display
  const [presentGeoText, setPresentGeoText] = useState("");
  const [permanentGeoText, setPermanentGeoText] = useState("");

  useEffect(() => {
    let live = true;
    const pGeo =
      profile?.presentAddress?.sameAsPermanent === false
        ? profile?.presentAddress?.geography
        : profile?.geography;
    geographyNames(pGeo)
      .then((names) => {
        if (live) setPresentGeoText(names.join(", "));
      })
      .catch(() => {
        if (live) setPresentGeoText("");
      });
    geographyNames(profile?.geography)
      .then((names) => {
        if (live) setPermanentGeoText(names.join(", "));
      })
      .catch(() => {
        if (live) setPermanentGeoText("");
      });
    return () => {
      live = false;
    };
  }, [profile?.geography, profile?.presentAddress, language]);

  // Tab 1 (General) draft
  const [genDraft, setGenDraft] = useState<any>({});
  const [confirmDelete, setConfirmDelete] = useState<{ kind: "education" | "work"; id: string; label: string } | null>(null);
  const openGeneralModal = () => {
    setFormErrors({});
    setError("");
    setGenDraft({
      displayName: profile?.displayName || profile?.citizenNameEn || ownCitizen?.nameEn || "",
      nameBn: profile?.nameBn || ownCitizen?.nameBn || "",
      citizenNameEn: profile?.citizenNameEn || ownCitizen?.nameEn || "",
      fatherNameBn: details?.fatherNameBn ?? "",
      fatherNameEn: details?.fatherNameEn ?? "",
      motherNameBn: details?.motherNameBn ?? "",
      motherNameEn: details?.motherNameEn ?? "",
      spouseNameBn: details?.spouseNameBn ?? "",
      spouseNameEn: details?.spouseNameEn ?? "",
      contactEmail: profile?.contactEmail || session?.user?.email || "",
      nid: "",
      birthReg: "",
      dateOfBirth: profile?.dateOfBirth || ownCitizen?.dateOfBirth || "",
      birthPlaceBn: profile?.birthPlaceBn || ownCitizen?.birthPlaceBn || "",
      birthPlaceEn: profile?.birthPlaceEn || ownCitizen?.birthPlaceEn || "",
      religion: profile?.religion || ownCitizen?.religion || "",
      gender: details?.gender || ownCitizen?.gender || "",
      bloodGroup: details?.bloodGroup || ownCitizen?.bloodGroup || "",
      weightKg:
        profile?.weightKg != null
          ? String(profile.weightKg)
          : ownCitizen?.weightKg != null
            ? String(ownCitizen.weightKg)
            : "",
      heightCm:
        profile?.heightCm != null
          ? String(profile.heightCm)
          : ownCitizen?.heightCm != null
            ? String(ownCitizen.heightCm)
            : "",
    });
    setModal("general");
  };

  // Tab 2 (Present address) draft
  const [presentDraft, setPresentDraft] = useState<{
    sameAsPermanent: boolean;
    addressType: "UNION" | "MUNICIPALITY" | "CITY_CORPORATION";
    geography: GeographyValue;
    postOffice: string;
    postCode: string;
    addressBn: string;
    addressEn: string;
    villageBn: string;
    villageEn: string;
    roadBn: string;
    roadEn: string;
    holdingBn: string;
    holdingEn: string;
    thana: string;
    houseName: string;
    houseKnownAs: string;
    ownershipType: "owner" | "tenant" | "";
  }>({
    sameAsPermanent: false,
    addressType: "UNION",
    geography: emptyGeography(),
    postOffice: "",
    postCode: "",
    addressBn: "",
    addressEn: "",
    villageBn: "",
    villageEn: "",
    roadBn: "",
    roadEn: "",
    holdingBn: "",
    holdingEn: "",
    thana: "",
    houseName: "",
    houseKnownAs: "",
    ownershipType: "owner",
  });

  const permanentAddressBnVal = (profile?.permanentAddressBn || ownCitizen?.addressBn || "").trim();
  const permanentAddressEnVal = (profile?.permanentAddressEn || ownCitizen?.addressEn || "").trim();
  const permanentGeoVal = profile?.geography || ownCitizen?.geography;
  const hasPermanentAddress = Boolean(
    permanentAddressBnVal || permanentAddressEnVal || permanentGeoVal?.divisionCode,
  );
  const presentMirrorsPermanent =
    hasPermanentAddress && profile?.presentAddress?.sameAsPermanent !== false;

  const openPresentModal = () => {
    setFormErrors({});
    setError("");
    const same = hasPermanentAddress && profile?.presentAddress?.sameAsPermanent !== false;
    const currentPresentGeo = same
      ? readGeography(permanentGeoVal)
      : readGeography(profile?.presentAddress?.geography);
    setPresentDraft({
      sameAsPermanent: same,
      addressType: same
        ? "UNION"
        : ((profile?.presentAddressType as "UNION" | "MUNICIPALITY" | "CITY_CORPORATION") || "UNION"),
      geography: currentPresentGeo,
      postOffice: same ? (profile?.postOffice || "") : (profile?.presentPostOffice || ""),
      postCode: same ? (profile?.postCode || "") : (profile?.presentPostCode || ""),
      addressBn: same
        ? permanentAddressBnVal
        : (profile?.presentAddress?.addressBn || ""),
      addressEn: same
        ? permanentAddressEnVal
        : (profile?.presentAddress?.addressEn || ""),
      villageBn: same ? (profile?.villageBn || "") : (profile?.presentVillageBn || ""),
      villageEn: same ? (profile?.villageEn || "") : (profile?.presentVillageEn || ""),
      roadBn: same ? (profile?.roadBn || "") : (profile?.presentRoadBn || ""),
      roadEn: same ? (profile?.roadEn || "") : (profile?.presentRoadEn || ""),
      holdingBn: same ? (profile?.holdingBn || "") : (profile?.presentHoldingBn || ""),
      holdingEn: same ? (profile?.holdingEn || "") : (profile?.presentHoldingEn || ""),
      thana: same ? (profile?.thana || "") : (profile?.presentThana || ""),
      houseName: profile?.houseName || "",
      houseKnownAs: profile?.houseKnownAs || "",
      ownershipType: (profile?.presentOwnershipType as "owner" | "tenant") || "owner",
    });
    setModal("present");
  };

  // Tab 3 (Permanent address change requests history)
  const [permRequests, setPermRequests] = useState<any[]>([]);
  const [permPage, setPermPage] = useState(1);
  const [permTotal, setPermTotal] = useState(0);

  // Tab 4 (Educations)
  const [educations, setEducations] = useState<any[]>([]);
  const [eduPage, setEduPage] = useState(1);
  const [eduTotal, setEduTotal] = useState(0);
  const [eduEditId, setEduEditId] = useState<string | null>(null);
  const [eduDraft, setEduDraft] = useState({
    examName: "",
    boardUniversity: "",
    passingYear: "",
    regNo: "",
    rollNo: "",
    result: "",
  });

  // Tab 5 (Work history)
  const [works, setWorks] = useState<any[]>([]);
  const [workPage, setWorkPage] = useState(1);
  const [workTotal, setWorkTotal] = useState(0);
  const [workEditId, setWorkEditId] = useState<string | null>(null);
  const [workDraft, setWorkDraft] = useState({
    organizationName: "",
    designation: "",
    joiningDate: "",
    jobStatus: "",
  });

  const citizenId = ownCitizen?.id as string | undefined;

  const loadEducations = useCallback(
    async (pageNo = eduPage) => {
      if (!citizenId) return;
      const r = await api(`/citizens/${citizenId}/educations?page=${pageNo}&pageSize=10`);
      setEducations(items(r));
      setEduTotal(r?.total ?? 0);
    },
    [citizenId, eduPage],
  );

  const loadWorks = useCallback(
    async (pageNo = workPage) => {
      if (!citizenId) return;
      const r = await api(`/citizens/${citizenId}/work-history?page=${pageNo}&pageSize=10`);
      setWorks(items(r));
      setWorkTotal(r?.total ?? 0);
    },
    [citizenId, workPage],
  );

  const loadPermRequests = useCallback(
    async (pageNo = permPage) => {
      if (!citizenId) return;
      const r = await api(
        `/citizens/${citizenId}/permanent-address-requests?page=${pageNo}&pageSize=5`,
      );
      setPermRequests(items(r));
      setPermTotal(r?.total ?? 0);
    },
    [citizenId, permPage],
  );

  useEffect(() => {
    if (!citizenId) return;
    if (tab === "education") {
      void loadEducations(eduPage).catch((e) =>
        setError((e as Error)?.message || choose({ bn: "শিক্ষাগত যোগ্যতার তথ্য লোড করা যায়নি।", en: "Failed to load education history." })),
      );
    }
    if (tab === "work") {
      void loadWorks(workPage).catch((e) =>
        setError((e as Error)?.message || choose({ bn: "কর্মক্ষেত্রের তথ্য লোড করা যায়নি।", en: "Failed to load work history." })),
      );
    }
    if (tab === "permanent") {
      void loadPermRequests(permPage).catch((e) =>
        setError((e as Error)?.message || choose({ bn: "স্থায়ী ঠিকানা পরিবর্তনের তথ্য লোড করা যায়নি।", en: "Failed to load permanent address requests." })),
      );
    }
  }, [citizenId, tab, eduPage, workPage, permPage, loadEducations, loadWorks, loadPermRequests]);

  async function saveGeneralModal(e: React.FormEvent) {
    e.preventDefault();
    if (!citizenId) return;
    setBusy(true);
    setError("");
    setMessage("");
    setFormErrors({});
    try {
      const saved = await api("/profile", "PATCH", {
        displayName: (genDraft.citizenNameEn || genDraft.displayName || profile.displayName || "").trim(),
        nameBn: genDraft.nameBn.trim(),
        ...(genDraft.citizenNameEn.trim() ? { citizenNameEn: genDraft.citizenNameEn.trim() } : {}),
        ...(genDraft.dateOfBirth ? { dateOfBirth: genDraft.dateOfBirth } : {}),
        birthPlaceBn: genDraft.birthPlaceBn.trim() || null,
        birthPlaceEn: genDraft.birthPlaceEn.trim() || null,
        religion: genDraft.religion || null,
        weightKg: genDraft.weightKg.trim() ? Number(genDraft.weightKg) : null,
        heightCm: genDraft.heightCm.trim() ? Number(genDraft.heightCm) : null,
        contactEmail: genDraft.contactEmail.trim() || null,
      });
      if (saved.citizenNameBn) saved.nameBn = saved.citizenNameBn;
      onProfileSaved(saved);

      const detailsBody: Record<string, unknown> = {
        fatherNameBn: genDraft.fatherNameBn.trim() || null,
        fatherNameEn: genDraft.fatherNameEn.trim() || null,
        motherNameBn: genDraft.motherNameBn.trim() || null,
        motherNameEn: genDraft.motherNameEn.trim() || null,
        spouseNameBn: genDraft.spouseNameBn.trim() || null,
        spouseNameEn: genDraft.spouseNameEn.trim() || null,
        gender: genDraft.gender || null,
        bloodGroup: genDraft.bloodGroup || null,
      };
      if (genDraft.nid.trim()) detailsBody.nid = genDraft.nid.trim();
      if (genDraft.birthReg.trim()) detailsBody.birthReg = genDraft.birthReg.trim();
      const updated = await api(`/citizens/${citizenId}/details`, "PATCH", detailsBody);
      onCitizenSaved({
        ...updated,
        nameBn: saved.citizenNameBn ?? updated.nameBn,
        nameEn: saved.citizenNameEn ?? updated.nameEn,
        dateOfBirth: saved.dateOfBirth ?? updated.dateOfBirth,
      });
      setModal(null);
      setMessage(
        choose({
          bn: "সাধারণ তথ্য সফলভাবে সংরক্ষণ করা হয়েছে।",
          en: "General information saved.",
        }),
      );
    } catch (err) {
      setFormErrors(fieldErrors(err));
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function savePresentModal(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    setFormErrors({});
    try {
      const geo = geographyPayload(presentDraft.geography);
      const addrBn = presentDraft.addressBn.trim();
      const addrEn = presentDraft.addressEn.trim() || addrBn;
      // r36: the two branches write disjoint column sets. SAME writes the
      // permanent parts (village/post/road/holding/thana) from the draft
      // and clears every present variant. DIFFERENT writes only the
      // present variants — it must never overwrite the permanent village/
      // post office with present-address text (the old branch copied the
      // full present address into villageBn/villageEn and the present
      // post office/code over the permanent ones).
      const body = presentDraft.sameAsPermanent && hasPermanentAddress
        ? {
            displayName: profile.displayName || profile.citizenNameEn || "Citizen",
            presentAddressType: "UNION" as const,
            villageBn: presentDraft.villageBn.trim() || null,
            villageEn: presentDraft.villageEn.trim() || null,
            postOffice: presentDraft.postOffice.trim() || null,
            postCode: presentDraft.postCode.trim() || null,
            roadBn: presentDraft.roadBn.trim() || null,
            roadEn: presentDraft.roadEn.trim() || null,
            holdingBn: presentDraft.holdingBn.trim() || null,
            holdingEn: presentDraft.holdingEn.trim() || null,
            thana: presentDraft.thana.trim() || null,
            houseName: presentDraft.houseName.trim() || null,
            houseKnownAs: presentDraft.houseKnownAs.trim() || null,
            presentVillageBn: null,
            presentVillageEn: null,
            presentRoadBn: null,
            presentRoadEn: null,
            presentHoldingBn: null,
            presentHoldingEn: null,
            presentThana: null,
            presentPostOffice: null,
            presentPostCode: null,
            presentAddress: { sameAsPermanent: true },
          }
        : {
            displayName: profile.displayName || profile.citizenNameEn || "Citizen",
            presentAddressType: presentDraft.addressType,
            presentPostOffice: presentDraft.postOffice.trim() || null,
            presentPostCode: presentDraft.postCode.trim() || null,
            presentOwnershipType: presentDraft.ownershipType || null,
            presentVillageBn: presentDraft.villageBn.trim() || null,
            presentVillageEn: presentDraft.villageEn.trim() || null,
            presentRoadBn: presentDraft.roadBn.trim() || null,
            presentRoadEn: presentDraft.roadEn.trim() || null,
            presentHoldingBn: presentDraft.holdingBn.trim() || null,
            presentHoldingEn: presentDraft.holdingEn.trim() || null,
            presentThana: presentDraft.thana.trim() || null,
            houseName: presentDraft.houseName.trim() || null,
            houseKnownAs: presentDraft.houseKnownAs.trim() || null,
            presentAddress: {
              sameAsPermanent: false,
              addressBn: addrBn,
              addressEn: addrEn,
              ...(geo.divisionCode ? { geography: geo } : {}),
            },
          };
      const saved = await api("/profile", "PATCH", body);
      if (saved.citizenNameBn) saved.nameBn = saved.citizenNameBn;
      onProfileSaved(saved);
      if (ownCitizen) {
        onCitizenSaved({
          ...ownCitizen,
          presentAddress: saved.presentAddress ?? ownCitizen.presentAddress,
        });
      }
      setModal(null);
      setMessage(
        choose({
          bn: "বর্তমান ঠিকানা সফলভাবে সংরক্ষণ করা হয়েছে।",
          en: "Present address saved.",
        }),
      );
    } catch (err) {
      setFormErrors(fieldErrors(err));
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveEducationModal(e: React.FormEvent) {
    e.preventDefault();
    if (!citizenId) return;
    setBusy(true);
    setError("");
    setFormErrors({});
    try {
      const body = {
        examName: eduDraft.examName.trim(),
        boardUniversity: eduDraft.boardUniversity.trim(),
        passingYear: eduDraft.passingYear.trim(),
        regNo: eduDraft.regNo.trim() || null,
        rollNo: eduDraft.rollNo.trim() || null,
        result: eduDraft.result.trim(),
      };
      if (eduEditId) {
        await api(`/citizens/${citizenId}/educations/${eduEditId}`, "PATCH", body);
      } else {
        await api(`/citizens/${citizenId}/educations`, "POST", body);
      }
      setModal(null);
      setEduPage(1);
      await loadEducations(1);
      setMessage(choose({ bn: "শিক্ষাগত যোগ্যতা সংরক্ষিত হয়েছে।", en: "Education saved." }));
    } catch (err) {
      setFormErrors(fieldErrors(err));
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteEducation(eduId: string) {
    if (!citizenId) return;
    setBusy(true);
    setError("");
    try {
      await api(`/citizens/${citizenId}/educations/${eduId}`, "DELETE");
      await loadEducations(eduPage);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveWorkModal(e: React.FormEvent) {
    e.preventDefault();
    if (!citizenId) return;
    setBusy(true);
    setError("");
    setFormErrors({});
    try {
      const body = {
        organizationName: workDraft.organizationName.trim(),
        designation: workDraft.designation.trim(),
        joiningDate: workDraft.joiningDate,
        jobStatus: workDraft.jobStatus.trim(),
      };
      if (workEditId) {
        await api(`/citizens/${citizenId}/work-history/${workEditId}`, "PATCH", body);
      } else {
        await api(`/citizens/${citizenId}/work-history`, "POST", body);
      }
      setModal(null);
      setWorkPage(1);
      await loadWorks(1);
      setMessage(choose({ bn: "কর্মক্ষেত্রের তথ্য সংরক্ষিত হয়েছে।", en: "Work history saved." }));
    } catch (err) {
      setFormErrors(fieldErrors(err));
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteWork(workId: string) {
    if (!citizenId) return;
    setBusy(true);
    setError("");
    try {
      await api(`/citizens/${citizenId}/work-history/${workId}`, "DELETE");
      await loadWorks(workPage);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const phoneDisplay =
    ownCitizen?.contactMobile || profile?.phone || session?.user?.phone || "—";
  const nidDisplay = ownCitizen?.nidHint || "—";
  const birthRegDisplay = ownCitizen?.birthRegHint || "—";
  const emptyText = choose({ bn: "দেওয়া নেই", en: "Not provided" });

  // Prottoyon Tab 1 display: 18 fields (no marital status / occupation here)
  const generalRows: { label: string; value: string; locked?: boolean }[] = useMemo(
    () => [
      {
        label: choose({ bn: "নাম (বাংলা)", en: "Name (Bangla)" }),
        value: profile?.nameBn || ownCitizen?.nameBn || "",
      },
      {
        label: choose({ bn: "নাম (ইংরেজি)", en: "Name (English)" }),
        value: profile?.citizenNameEn || ownCitizen?.nameEn || "",
      },
      {
        label: choose({ bn: "পিতার নাম (বাংলা)", en: "Father's name (Bangla)" }),
        value: details?.fatherNameBn || "",
      },
      {
        label: choose({ bn: "পিতার নাম (ইংরেজি)", en: "Father's name (English)" }),
        value: details?.fatherNameEn || "",
      },
      {
        label: choose({ bn: "মাতার নাম (বাংলা)", en: "Mother's name (Bangla)" }),
        value: details?.motherNameBn || "",
      },
      {
        label: choose({ bn: "মাতার নাম (ইংরেজি)", en: "Mother's name (English)" }),
        value: details?.motherNameEn || "",
      },
      {
        label: choose({ bn: "স্বামী/স্ত্রীর নাম (বাংলা)", en: "Spouse's name (Bangla)" }),
        value: details?.spouseNameBn || "",
      },
      {
        label: choose({ bn: "স্বামী/স্ত্রীর নাম (ইংরেজি)", en: "Spouse's name (English)" }),
        value: details?.spouseNameEn || "",
      },
      {
        label: choose({ bn: "ফোন নম্বর", en: "Phone number" }),
        value: phoneDisplay,
        locked: true,
      },
      {
        label: choose({ bn: "ইমেইল", en: "Email" }),
        value: profile?.contactEmail || session?.user?.email || "",
      },
      {
        label: choose({ bn: "জাতীয় পরিচয়পত্র নং", en: "National ID no." }),
        value: nidDisplay,
        locked: true,
      },
      {
        label: choose({ bn: "জন্ম নিবন্ধন নং", en: "Birth registration no." }),
        value: birthRegDisplay,
      },
      {
        label: choose({ bn: "জন্ম তারিখ", en: "Date of birth" }),
        value: profile?.dateOfBirth
          ? formatDate(profile.dateOfBirth, language)
          : "",
      },
      {
        label: choose({ bn: "জন্ম স্থান (বাংলা)", en: "Birth place (Bangla)" }),
        value: profile?.birthPlaceBn || ownCitizen?.birthPlaceBn || "",
      },
      {
        label: choose({ bn: "জন্ম স্থান (ইংরেজি)", en: "Birth place (English)" }),
        value: profile?.birthPlaceEn || ownCitizen?.birthPlaceEn || "",
      },
      {
        label: choose({ bn: "ধর্ম", en: "Religion" }),
        value: profile?.religion && RELIGION_LABELS[profile.religion]
          ? choose(RELIGION_LABELS[profile.religion])
          : "",
      },
      {
        label: choose({ bn: "লিঙ্গ", en: "Gender" }),
        value: details?.gender && GENDER_LABELS[details.gender]
          ? choose(GENDER_LABELS[details.gender])
          : "",
      },
      {
        label: choose({ bn: "রক্তের গ্রুপ · ওজন ও উচ্চতা", en: "Blood group · Weight & height" }),
        value: [
          details?.bloodGroup || "",
          profile?.weightKg != null ? `${localDigits(String(profile.weightKg), language)} কেজি` : "",
          profile?.heightCm != null ? `${localDigits(String(profile.heightCm), language)} সে.মি` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      },
    ],
    [profile, ownCitizen, details, phoneDisplay, nidDisplay, birthRegDisplay, session?.user?.email, language],
  );

  const tabs: { id: ProfileTab; bn: string; en: string }[] = [
    { id: "general", bn: "১. সাধারণ তথ্য", en: "1. General info" },
    { id: "present", bn: "২. বর্তমান ঠিকানা", en: "2. Present address" },
    { id: "permanent", bn: "৩. স্থায়ী ঠিকানা", en: "3. Permanent address" },
    { id: "education", bn: "৪. শিক্ষাগত যোগ্যতা", en: "4. Education" },
    { id: "work", bn: "৫. কর্মক্ষেত্রের ইতিহাস", en: "5. Work history" },
  ];

  const presentAreaLabel =
    presentDraft.addressType === "CITY_CORPORATION"
      ? choose({
          bn: "সিটি কর্পোরেশন / উপজেলা ও এলাকা",
          en: "City corporation / upazila & area",
        })
      : presentDraft.addressType === "MUNICIPALITY"
        ? choose({ bn: "পৌরসভা / উপজেলা ও এলাকা", en: "Municipality / upazila & area" })
        : choose({ bn: "ইউনিয়ন ও ওয়ার্ড", en: "Union & ward" });

  const eduTotalPages = Math.max(1, Math.ceil(eduTotal / 10));
  const workTotalPages = Math.max(1, Math.ceil(workTotal / 10));
  const permTotalPages = Math.max(1, Math.ceil(permTotal / 5));

  return (
    <div className="cp-wrap" data-testid="citizen-prottoyon-profile">
      <section className="cp-hero-card">
        <div className="cp-identity">
          <div className="cp-portrait">
            {ownCitizen?.hasPhoto ? (
              <img
                src={`/api/v1/citizens/${ownCitizen.id}/photo/image?v=${ownCitizen.photoUpdatedAt || ""}`}
                alt={profile?.nameBn || ownCitizen?.nameBn || "Citizen photo"}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : (
              <span>
                {(profile?.nameBn || profile?.displayName || "ন").trim().slice(0, 1)}
              </span>
            )}
          </div>
          <div>
            <h2>
              {tx(profile?.nameBn || ownCitizen?.nameBn || profile?.displayName || "")}
              {profile?.citizenNameEn ? ` (${profile.citizenNameEn})` : ""}
            </h2>
            <div className="cp-identity-meta">
              <span>
                {choose({ bn: "মোবাইল:", en: "Phone:" })} {tx(phoneDisplay)}
              </span>
              <span>
                {choose({ bn: "এনআইডি:", en: "NID:" })} {tx(nidDisplay)}
              </span>
              <span>
                {choose({ bn: "আওতাধীন অফিস:", en: "Union:" })}{" "}
                {session?.tenant
                  ? choose({
                      bn: session.tenant.nameBn || session.tenant.name_bn || "",
                      en: session.tenant.nameEn || session.tenant.name_en || "",
                    })
                  : "—"}
              </span>
            </div>
          </div>
        </div>
        <span className="cp-status-badge">
          {choose({ bn: "প্রোফাইল ব্যবস্থাপনা", en: "Profile management" })}
        </span>
      </section>

      {ownCitizen?.id && (
        <section className="panel" data-testid="citizen-documents-vault">
          <CitizenDocumentsVault citizen={ownCitizen} canEdit onChanged={onCitizenSaved} />
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {tx(error)}
        </p>
      )}
      {message && (
        <p className="status" role="status">
          {tx(message)}
        </p>
      )}

      <section className="panel">
        <div
          className="cp-tabs"
          role="tablist"
          aria-label={choose({ bn: "প্রোফাইলের ধাপসমূহ", en: "Profile sections" })}
        >
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              className="cp-tab"
              aria-selected={tab === item.id}
              data-testid={`profile-tab-${item.id}`}
              onClick={() => {
                setTab(item.id);
                setError("");
                setMessage("");
              }}
            >
              {choose({ bn: item.bn, en: item.en })}
            </button>
          ))}
        </div>

        {tab === "general" && (
          <div role="tabpanel" aria-label={choose({ bn: "সাধারণ তথ্য", en: "General info" })}>
            <div className="cp-tab-head">
              <div>
                <h3>{choose({ bn: "সাধারণ তথ্য", en: "General information" })}</h3>
                <p className="hint">
                  {choose({
                    bn: "জাতীয় পরিচয়পত্র নম্বর সুরক্ষিত। মোবাইল নম্বর নিচের যাচাইকরণ অংশ থেকে কোড দিয়ে বদলানো যাবে।",
                    en: "NID is protected. Change the mobile number with a verification code in the section below.",
                  })}
                </p>
              </div>
              <button type="button" data-testid="edit-general-btn" onClick={openGeneralModal}>
                {choose({ bn: "সম্পাদনা করুন", en: "Edit general info" })}
              </button>
            </div>
            <div className="cp-info-grid">
              {generalRows.map((row) => (
                <div className="cp-info-cell" key={row.label}>
                  <div className="cp-info-label">
                    <span>{row.label}</span>
                    {row.locked && (
                      <span className="cp-lock-badge">
                        {choose({ bn: "অপরিবর্তনীয়", en: "Read-only" })}
                      </span>
                    )}
                  </div>
                  <div className={`cp-info-value${row.value ? "" : " empty"}`}>
                    {row.value ? tx(row.value) : emptyText}
                  </div>
                </div>
              ))}
            </div>
            {/* R36: mobile verify/change lives in the citizen profile —
                send code, enter code, Save enables on the verified
                mobile alone. The grid above only ever shows the saved
                number; a verified-but-unsaved number is labelled as such
                inside SignInIdentifiers. */}
            <div data-testid="profile-mobile-verify">
              <SignInIdentifiers />
            </div>
          </div>
        )}

        {tab === "present" && (
          <div role="tabpanel" aria-label={choose({ bn: "বর্তমান ঠিকানা", en: "Present address" })}>
            <div className="cp-tab-head">
              <div>
                <h3>{choose({ bn: "বর্তমান ঠিকানা", en: "Present address" })}</h3>
                <p className="hint">
                  {choose({
                    bn: "আপনার বর্তমান ঠিকানার ইউনিয়ন অনুযায়ী সনদের আবেদন গৃহীত হয়।",
                    en: "Certificate applications resolve to your current-address union office.",
                  })}
                </p>
                {hasPermanentAddress && (
                  <p className="hint" data-testid="present-same-status">
                    <strong>
                      {presentMirrorsPermanent
                        ? choose({
                            bn: "✓ স্থায়ী ও বর্তমান ঠিকানা একই (স্থায়ী ঠিকানা থেকে স্বয়ংক্রিয়ভাবে প্রদর্শিত)",
                            en: "✓ Permanent and present address are the same (mirrored from permanent address)",
                          })
                        : choose({
                            bn: "বর্তমান ঠিকানা স্থায়ী ঠিকানা থেকে আলাদা",
                            en: "Separate present address",
                          })}
                    </strong>
                  </p>
                )}
              </div>
              <button type="button" data-testid="edit-present-btn" onClick={openPresentModal}>
                {choose({ bn: "সম্পাদনা করুন", en: "Edit present address" })}
              </button>
            </div>
            <div className="cp-info-grid">
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "ঠিকানার ধরণ", en: "Address type" })}</span>
                </div>
                <div className="cp-info-value">
                  {choose(
                    ADDRESS_TYPE_LABELS[(presentMirrorsPermanent ? "UNION" : profile?.presentAddressType) || "UNION"] ??
                      ADDRESS_TYPE_LABELS.UNION,
                  )}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "প্রশাসনিক এলাকা", en: "Administrative area" })}</span>
                </div>
                <div className={`cp-info-value${presentGeoText ? "" : " empty"}`}>
                  {presentGeoText || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "ডাকঘর", en: "Post office" })}</span>
                </div>
                <div
                  className={`cp-info-value${(presentMirrorsPermanent ? profile?.postOffice : profile?.presentPostOffice) ? "" : " empty"}`}
                >
                  {(presentMirrorsPermanent
                    ? profile?.postOffice
                    : profile?.presentPostOffice) || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "পোস্ট কোড", en: "Post code" })}</span>
                </div>
                <div
                  className={`cp-info-value${(presentMirrorsPermanent ? profile?.postCode : profile?.presentPostCode) ? "" : " empty"}`}
                >
                  {(presentMirrorsPermanent
                    ? profile?.postCode
                    : profile?.presentPostCode) || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "গ্রাম / রাস্তা (বাংলা)", en: "Village / road (Bangla)" })}</span>
                </div>
                <div className="cp-info-value">
                  {(presentMirrorsPermanent
                    ? permanentAddressBnVal || profile?.villageBn
                    : profile?.presentAddress?.sameAsPermanent === false
                      ? profile.presentAddress.addressBn
                      : profile?.villageBn || profile?.permanentAddressBn) || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "মালিকানার ধরণ", en: "Ownership type" })}</span>
                </div>
                <div
                  className={`cp-info-value${profile?.presentOwnershipType ? "" : " empty"}`}
                >
                  {profile?.presentOwnershipType &&
                  OWNERSHIP_LABELS[profile.presentOwnershipType]
                    ? choose(OWNERSHIP_LABELS[profile.presentOwnershipType])
                    : emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "বাড়ি / গ্রাম / রাস্তা / হোল্ডিং / থানা", en: "House / village / road / holding / thana" })}</span>
                </div>
                <div className="cp-info-value">
                  {(presentMirrorsPermanent
                    ? [profile?.houseName, profile?.villageBn, profile?.roadBn, profile?.holdingBn, profile?.thana]
                    : [profile?.houseName, profile?.presentVillageBn, profile?.presentRoadBn, profile?.presentHoldingBn, profile?.presentThana]
                  )
                    .filter(Boolean)
                    .join(", ") || emptyText}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === "permanent" && (
          <div role="tabpanel" aria-label={choose({ bn: "স্থায়ী ঠিকানা", en: "Permanent address" })}>
            <div className="cp-tab-head">
              <div>
                <h3>{choose({ bn: "স্থায়ী ঠিকানা", en: "Permanent address" })}</h3>
                <p className="hint">
                  {choose({
                    bn: "স্থায়ী ঠিকানা সরাসরি পরিবর্তন করা যায় না — পরিবর্তন করতে নিচের বাটন থেকে অনুরোধ পাঠান।",
                    en: "Permanent address is display-only; submit an address change request to update it.",
                  })}
                </p>
              </div>
            </div>
            <div className="cp-perm-banner">
              <div>
                <strong>
                  {choose({
                    bn: "স্থায়ী ঠিকানা সংশোধনের প্রয়োজন হলে অফিস অনুমোদনের জন্য অনুরোধ পাঠান।",
                    en: "Need to update your permanent address? Submit an office review request.",
                  })}
                </strong>
              </div>
              <button
                type="button"
                data-testid="request-permanent-change-btn"
                onClick={onOpenPermanentChange}
              >
                {choose({
                  bn: "স্থায়ী ঠিকানা পরিবর্তনের জন্য অনুরোধ করুন",
                  en: "Request permanent address change",
                })}
              </button>
            </div>
            <div className="cp-info-grid">
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "প্রশাসনিক এলাকা", en: "Administrative area" })}</span>
                </div>
                <div className={`cp-info-value${permanentGeoText ? "" : " empty"}`}>
                  {permanentGeoText || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "স্থায়ী ঠিকানা (বাংলা)", en: "Permanent address (Bangla)" })}</span>
                </div>
                <div className="cp-info-value">
                  {profile?.permanentAddressBn || ownCitizen?.addressBn || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "স্থায়ী ঠিকানা (ইংরেজি)", en: "Permanent address (English)" })}</span>
                </div>
                <div className="cp-info-value">
                  {profile?.permanentAddressEn || ownCitizen?.addressEn || emptyText}
                </div>
              </div>
              <div className="cp-info-cell">
                <div className="cp-info-label">
                  <span>{choose({ bn: "গ্রাম ও ডাকঘর", en: "Village & post office" })}</span>
                </div>
                <div className="cp-info-value">
                  {[
                    profile?.houseName,
                    profile?.villageBn,
                    profile?.roadBn,
                    profile?.holdingBn,
                    profile?.postOffice,
                    profile?.postCode,
                    profile?.thana,
                  ]
                    .filter(Boolean)
                    .join(", ") || emptyText}
                </div>
              </div>
            </div>

            {permRequests.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h4>{choose({ bn: "সাম্প্রতিক পরিবর্তন অনুরোধসমূহ", en: "Recent change requests" })}</h4>
                <div className="cp-table-wrap">
                  <table className="cp-table">
                    <thead>
                      <tr>
                        <th>{choose({ bn: "প্রস্তাবিত ঠিকানা", en: "Requested address" })}</th>
                        <th>{choose({ bn: "ডাকঘর ও থানা", en: "Post office & thana" })}</th>
                        <th>{choose({ bn: "তারিখ", en: "Date" })}</th>
                        <th>{choose({ bn: "অবস্থা", en: "Status" })}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {permRequests.map((req) => (
                        <tr key={req.id}>
                          <td>{req.addressBn}</td>
                          <td>{[req.postOffice, req.thana].filter(Boolean).join(", ") || "—"}</td>
                          <td>{formatDate(req.createdAt, language)}</td>
                          <td>
                            <span className="cp-status-badge">{req.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {permTotalPages > 1 && (
                  <div className="cp-pager">
                    <span>
                      {choose({
                        bn: `পৃষ্ঠা ${localDigits(String(permPage), "bn")} / ${localDigits(String(permTotalPages), "bn")}`,
                        en: `Page ${permPage} / ${permTotalPages}`,
                      })}
                    </span>
                    <div className="cp-pager-btns">
                      <button
                        type="button"
                        className="secondary"
                        disabled={permPage <= 1}
                        onClick={() => setPermPage((p) => p - 1)}
                      >
                        {choose({ bn: "পূর্ববর্তী", en: "Previous" })}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={permPage >= permTotalPages}
                        onClick={() => setPermPage((p) => p + 1)}
                      >
                        {choose({ bn: "পরবর্তী", en: "Next" })}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "education" && (
          <div role="tabpanel" aria-label={choose({ bn: "শিক্ষাগত যোগ্যতা", en: "Education" })}>
            <div className="cp-tab-head">
              <div>
                <h3>{choose({ bn: "শিক্ষাগত যোগ্যতা", en: "Educational qualifications" })}</h3>
                <p className="hint">
                  {choose({
                    bn: "আপনার শিক্ষাগত পরীক্ষার বিবরণ যোগ ও হালনাগাদ করুন।",
                    en: "Add and maintain your examination records.",
                  })}
                </p>
              </div>
              <button
                type="button"
                data-testid="add-education-btn"
                onClick={() => {
                  setEduEditId(null);
                  setEduDraft({
                    examName: "",
                    boardUniversity: "",
                    passingYear: "",
                    regNo: "",
                    rollNo: "",
                    result: "",
                  });
                  setFormErrors({});
                  setModal("education");
                }}
              >
                + {choose({ bn: "যোগ করুন", en: "Add education" })}
              </button>
            </div>
            <div className="cp-table-wrap">
              <table className="cp-table">
                <thead>
                  <tr>
                    <th>{choose({ bn: "পরীক্ষার নাম", en: "Exam name" })}</th>
                    <th>{choose({ bn: "বোর্ড/বিশ্ববিদ্যালয়", en: "Board/University" })}</th>
                    <th>{choose({ bn: "পাশের সন", en: "Passing year" })}</th>
                    <th>{choose({ bn: "রেজি. নং", en: "Reg. no." })}</th>
                    <th>{choose({ bn: "রোল নং", en: "Roll no." })}</th>
                    <th>{choose({ bn: "ফলাফল", en: "Result" })}</th>
                    <th>{choose({ bn: "কর্ম", en: "Actions" })}</th>
                  </tr>
                </thead>
                <tbody>
                  {educations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="hint">
                        {choose({
                          bn: "কোনো শিক্ষাগত তথ্য এখনো যোগ করা হয়নি।",
                          en: "No education records added yet.",
                        })}
                      </td>
                    </tr>
                  ) : (
                    educations.map((row) => (
                      <tr key={row.id}>
                        <td>{row.examName}</td>
                        <td>{row.boardUniversity}</td>
                        <td>{localDigits(row.passingYear, language)}</td>
                        <td>{row.regNo || "—"}</td>
                        <td>{row.rollNo || "—"}</td>
                        <td>{row.result}</td>
                        <td>
                          <div className="cp-row-actions">
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => {
                                setEduEditId(row.id);
                                setEduDraft({
                                  examName: row.examName || "",
                                  boardUniversity: row.boardUniversity || "",
                                  passingYear: row.passingYear || "",
                                  regNo: row.regNo || "",
                                  rollNo: row.rollNo || "",
                                  result: row.result || "",
                                });
                                setFormErrors({});
                                setModal("education");
                              }}
                            >
                              {choose({ bn: "সম্পাদনা", en: "Edit" })}
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                setConfirmDelete({
                                  kind: "education",
                                  id: row.id,
                                  label: row.examName || "",
                                })
                              }
                            >
                              {choose({ bn: "মুছুন", en: "Delete" })}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {eduTotalPages > 1 && (
              <div className="cp-pager">
                <span>
                  {choose({
                    bn: `পৃষ্ঠা ${localDigits(String(eduPage), "bn")} / ${localDigits(String(eduTotalPages), "bn")} (মোট ${localDigits(String(eduTotal), "bn")})`,
                    en: `Page ${eduPage} / ${eduTotalPages} (${eduTotal} records)`,
                  })}
                </span>
                <div className="cp-pager-btns">
                  <button
                    type="button"
                    className="secondary"
                    disabled={eduPage <= 1}
                    onClick={() => setEduPage((p) => p - 1)}
                  >
                    {choose({ bn: "পূর্ববর্তী", en: "Previous" })}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={eduPage >= eduTotalPages}
                    onClick={() => setEduPage((p) => p + 1)}
                  >
                    {choose({ bn: "পরবর্তী", en: "Next" })}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "work" && (
          <div role="tabpanel" aria-label={choose({ bn: "কর্মক্ষেত্রের ইতিহাস", en: "Work history" })}>
            <div className="cp-tab-head">
              <div>
                <h3>{choose({ bn: "কর্মক্ষেত্রের ইতিহাস", en: "Work history" })}</h3>
                <p className="hint">
                  {choose({
                    bn: "বর্তমান ও পূর্ববর্তী কর্মস্থলের তথ্য যোগ করুন।",
                    en: "Add your workplace and role records.",
                  })}
                </p>
              </div>
              <button
                type="button"
                data-testid="add-work-btn"
                onClick={() => {
                  setWorkEditId(null);
                  setWorkDraft({
                    organizationName: "",
                    designation: "",
                    joiningDate: "",
                    jobStatus: "",
                  });
                  setFormErrors({});
                  setModal("work");
                }}
              >
                + {choose({ bn: "যোগ করুন", en: "Add work" })}
              </button>
            </div>
            <div className="cp-table-wrap">
              <table className="cp-table">
                <thead>
                  <tr>
                    <th>{choose({ bn: "প্রতিষ্ঠানের নাম", en: "Organization name" })}</th>
                    <th>{choose({ bn: "পদবী", en: "Designation" })}</th>
                    <th>{choose({ bn: "যোগদানের তারিখ", en: "Joining date" })}</th>
                    <th>{choose({ bn: "চাকুরীর অবস্থা", en: "Job status" })}</th>
                    <th>{choose({ bn: "কর্ম", en: "Actions" })}</th>
                  </tr>
                </thead>
                <tbody>
                  {works.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="hint">
                        {choose({
                          bn: "কোনো কর্মক্ষেত্রের তথ্য এখনো যোগ করা হয়নি।",
                          en: "No work history records added yet.",
                        })}
                      </td>
                    </tr>
                  ) : (
                    works.map((row) => (
                      <tr key={row.id}>
                        <td>{row.organizationName}</td>
                        <td>{row.designation}</td>
                        <td>{formatDate(row.joiningDate, language)}</td>
                        <td>{row.jobStatus}</td>
                        <td>
                          <div className="cp-row-actions">
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => {
                                setWorkEditId(row.id);
                                setWorkDraft({
                                  organizationName: row.organizationName || "",
                                  designation: row.designation || "",
                                  joiningDate: String(row.joiningDate || "").slice(0, 10),
                                  jobStatus: row.jobStatus || "",
                                });
                                setFormErrors({});
                                setModal("work");
                              }}
                            >
                              {choose({ bn: "সম্পাদনা", en: "Edit" })}
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                setConfirmDelete({
                                  kind: "work",
                                  id: row.id,
                                  label: row.organizationName || "",
                                })
                              }
                            >
                              {choose({ bn: "মুছুন", en: "Delete" })}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {workTotalPages > 1 && (
              <div className="cp-pager">
                <span>
                  {choose({
                    bn: `পৃষ্ঠা ${localDigits(String(workPage), "bn")} / ${localDigits(String(workTotalPages), "bn")} (মোট ${localDigits(String(workTotal), "bn")})`,
                    en: `Page ${workPage} / ${workTotalPages} (${workTotal} records)`,
                  })}
                </span>
                <div className="cp-pager-btns">
                  <button
                    type="button"
                    className="secondary"
                    disabled={workPage <= 1}
                    onClick={() => setWorkPage((p) => p - 1)}
                  >
                    {choose({ bn: "পূর্ববর্তী", en: "Previous" })}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={workPage >= workTotalPages}
                    onClick={() => setWorkPage((p) => p + 1)}
                  >
                    {choose({ bn: "পরবর্তী", en: "Next" })}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Tab 1 Modal: General Info */}
      {modal === "general" && (
        <div className="cp-modal-backdrop" role="presentation" onClick={() => setModal(null)}>
          <div
            ref={modalRef}
            className="cp-modal"
            role="dialog"
            aria-modal="true"
            aria-label={choose({ bn: "সাধারণ তথ্য সম্পাদনা", en: "Edit general information" })}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cp-modal-head">
              <h3>{choose({ bn: "সাধারণ তথ্য সম্পাদনা করুন", en: "Edit general information" })}</h3>
              <button type="button" className="text-button" aria-label={choose({ bn: "বন্ধ করুন", en: "Close" })} onClick={() => setModal(null)}>
                ✕
              </button>
            </div>
            <form onSubmit={saveGeneralModal}>
              <div className="cp-modal-body">
                <div className="form-grid">
                  <label htmlFor="gen-name-bn">
                    {choose({ bn: "নাম (বাংলা) *", en: "Name (Bangla) *" })}
                    <input
                      id="gen-name-bn"
                      value={genDraft.nameBn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, nameBn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-name-en">
                    {choose({ bn: "নাম (ইংরেজি) *", en: "Name (English) *" })}
                    <input
                      id="gen-name-en"
                      value={genDraft.citizenNameEn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, citizenNameEn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-dob">
                    {choose({ bn: "জন্ম তারিখ *", en: "Date of birth *" })}
                    <input
                      id="gen-dob"
                      type="date"
                      value={genDraft.dateOfBirth || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, dateOfBirth: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-father-bn">
                    {choose({ bn: "পিতার নাম (বাংলা) *", en: "Father's name (Bangla) *" })}
                    <input
                      id="gen-father-bn"
                      value={genDraft.fatherNameBn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, fatherNameBn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-father-en">
                    {choose({ bn: "পিতার নাম (ইংরেজি) *", en: "Father's name (English) *" })}
                    <input
                      id="gen-father-en"
                      value={genDraft.fatherNameEn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, fatherNameEn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-religion">
                    {choose({ bn: "ধর্ম *", en: "Religion *" })}
                    <select
                      id="gen-religion"
                      value={genDraft.religion || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, religion: e.target.value })}
                      required
                    >
                      <option value="">{choose({ bn: "নির্বাচন করুন", en: "Select religion" })}</option>
                      {Object.entries(RELIGION_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {choose(lbl)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor="gen-mother-bn">
                    {choose({ bn: "মাতার নাম (বাংলা) *", en: "Mother's name (Bangla) *" })}
                    <input
                      id="gen-mother-bn"
                      value={genDraft.motherNameBn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, motherNameBn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-mother-en">
                    {choose({ bn: "মাতার নাম (ইংরেজি) *", en: "Mother's name (English) *" })}
                    <input
                      id="gen-mother-en"
                      value={genDraft.motherNameEn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, motherNameEn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-gender">
                    {choose({ bn: "লিঙ্গ *", en: "Gender *" })}
                    <select
                      id="gen-gender"
                      value={genDraft.gender || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, gender: e.target.value })}
                      required
                    >
                      <option value="">{choose({ bn: "নির্বাচন করুন", en: "Select gender" })}</option>
                      {Object.entries(GENDER_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {choose(lbl)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor="gen-spouse-bn">
                    {choose({ bn: "স্বামী/স্ত্রীর নাম (বাংলা)", en: "Spouse's name (Bangla)" })}
                    <input
                      id="gen-spouse-bn"
                      value={genDraft.spouseNameBn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, spouseNameBn: e.target.value })}
                    />
                  </label>
                  <label htmlFor="gen-spouse-en">
                    {choose({ bn: "স্বামী/স্ত্রীর নাম (ইংরেজি)", en: "Spouse's name (English)" })}
                    <input
                      id="gen-spouse-en"
                      value={genDraft.spouseNameEn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, spouseNameEn: e.target.value })}
                    />
                  </label>
                  <label htmlFor="gen-blood">
                    {choose({ bn: "রক্তের গ্রুপ *", en: "Blood group *" })}
                    <select
                      id="gen-blood"
                      value={genDraft.bloodGroup || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, bloodGroup: e.target.value })}
                      required
                    >
                      <option value="">{choose({ bn: "নির্বাচন করুন", en: "Select blood group" })}</option>
                      {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor="gen-phone-ro" className="cp-readonly-field">
                    {choose({ bn: "ফোন নম্বর * (অপরিবর্তনীয়)", en: "Phone number * (Read-only)" })}
                    <input id="gen-phone-ro" value={phoneDisplay} readOnly />
                  </label>
                  <label htmlFor="gen-nid">
                    {choose({
                      bn: "জাতীয় পরিচয়পত্র নং (NID)",
                      en: "National ID no. (NID)",
                    })}
                    <input
                      id="gen-nid"
                      value={genDraft.nid || ""}
                      onChange={(e) => {
                        setGenDraft({ ...genDraft, nid: e.target.value });
                        if (formErrors.nid) setFormErrors(({ nid: _drop, ...rest }) => rest);
                      }}
                      aria-invalid={!!formErrors.nid}
                      aria-describedby={formErrors.nid ? "gen-nid-error" : undefined}
                      placeholder={
                        ownCitizen?.nidHint
                          ? `${ownCitizen.nidHint}`
                          : choose({ bn: "১০, ১৩ বা ১৭ সংখ্যার NID নম্বর", en: "10, 13 or 17 digit NID number" })
                      }
                    />
                  </label>
                  <label htmlFor="gen-birth-reg">
                    {choose({ bn: "জন্ম নিবন্ধন নং", en: "Birth registration no." })}
                    <input
                      id="gen-birth-reg"
                      value={genDraft.birthReg || ""}
                      onChange={(e) => {
                        setGenDraft({ ...genDraft, birthReg: e.target.value });
                        if (formErrors.birthReg) setFormErrors(({ birthReg: _drop, ...rest }) => rest);
                      }}
                      aria-invalid={!!formErrors.birthReg}
                      aria-describedby={formErrors.birthReg ? "gen-birth-reg-error" : undefined}
                      placeholder={
                        ownCitizen?.birthRegHint
                          ? `${ownCitizen.birthRegHint}`
                          : choose({ bn: "১৭ সংখ্যার নম্বর", en: "17-digit number" })
                      }
                    />
                  </label>
                  <label htmlFor="gen-email">
                    {choose({ bn: "ইমেইল", en: "Email" })}
                    <input
                      id="gen-email"
                      type="email"
                      value={genDraft.contactEmail || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, contactEmail: e.target.value })}
                    />
                  </label>
                  <label htmlFor="gen-birthplace-bn">
                    {choose({ bn: "জন্ম স্থান (বাংলা) *", en: "Birth place (Bangla) *" })}
                    <input
                      id="gen-birthplace-bn"
                      value={genDraft.birthPlaceBn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, birthPlaceBn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-birthplace-en">
                    {choose({ bn: "জন্ম স্থান (ইংরেজি) *", en: "Birth place (English) *" })}
                    <input
                      id="gen-birthplace-en"
                      value={genDraft.birthPlaceEn || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, birthPlaceEn: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="gen-weight">
                    {choose({ bn: "ওজন (কেজি)", en: "Weight (kg)" })}
                    <input
                      id="gen-weight"
                      type="number"
                      step="0.1"
                      min="1"
                      max="400"
                      value={genDraft.weightKg || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, weightKg: e.target.value })}
                    />
                  </label>
                  <label htmlFor="gen-height">
                    {choose({ bn: "উচ্চতা (সে.মি)", en: "Height (cm)" })}
                    <input
                      id="gen-height"
                      type="number"
                      step="0.1"
                      min="30"
                      max="260"
                      value={genDraft.heightCm || ""}
                      onChange={(e) => setGenDraft({ ...genDraft, heightCm: e.target.value })}
                    />
                  </label>
                </div>
                {ownCitizen && (
                  <div style={{ borderTop: "1px solid var(--du-line, #d9e2dc)", paddingTop: 12 }}>
                    <strong>{choose({ bn: "ছবি আপলোড (ঐচ্ছিক)", en: "Photo upload (optional)" })}</strong>
                    <CitizenPhoto citizen={ownCitizen} onChanged={onCitizenSaved} />
                  </div>
                )}
                {error && (
                  <p className="error" role="alert">
                    {tx(error)}
                  </p>
                )}
                {formErrors.nid && (
                  <p id="gen-nid-error" className="error" role="alert">
                    {tx(formErrors.nid)}
                  </p>
                )}
                {formErrors.birthReg && (
                  <p id="gen-birth-reg-error" className="error" role="alert">
                    {tx(formErrors.birthReg)}
                  </p>
                )}
                {Object.entries(formErrors)
                  .filter(([k]) => k !== "nid" && k !== "birthReg")
                  .map(([k, msg]) => (
                    <p key={k} className="error" role="alert">
                      {tx(msg)}
                    </p>
                  ))}
              </div>
              <div className="cp-modal-foot">
                <button type="button" className="secondary" onClick={() => setModal(null)}>
                  {choose({ bn: "বাতিল", en: "Cancel" })}
                </button>
                <button type="submit" disabled={busy}>
                  {busy
                    ? t("Saving…")
                    : choose({ bn: "সংরক্ষণ করুন", en: "Save changes" })}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tab 2 Modal: Present Address */}
      {modal === "present" && (
        <div className="cp-modal-backdrop" role="presentation" onClick={() => setModal(null)}>
          <div
            ref={modalRef}
            className="cp-modal"
            role="dialog"
            aria-modal="true"
            aria-label={choose({ bn: "বর্তমান ঠিকানা সম্পাদনা", en: "Edit present address" })}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cp-modal-head">
              <h3>{choose({ bn: "বর্তমান ঠিকানা সম্পাদনা করুন", en: "Edit present address" })}</h3>
              <button type="button" className="text-button" aria-label={choose({ bn: "বন্ধ করুন", en: "Close" })} onClick={() => setModal(null)}>
                ✕
              </button>
            </div>
            <form onSubmit={savePresentModal}>
              <div className="cp-modal-body">
                <label
                  htmlFor="present-same-as-permanent"
                  style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.5rem", fontWeight: 600 }}
                >
                  <input
                    id="present-same-as-permanent"
                    type="checkbox"
                    checked={presentDraft.sameAsPermanent}
                    disabled={!hasPermanentAddress}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      if (checked) {
                        setPresentDraft({
                          ...presentDraft,
                          sameAsPermanent: true,
                          addressType: "UNION",
                          geography: readGeography(permanentGeoVal),
                          postOffice: profile?.postOffice || "",
                          postCode: profile?.postCode || "",
                          addressBn: permanentAddressBnVal,
                          addressEn: permanentAddressEnVal,
                          villageBn: profile?.villageBn || "",
                          villageEn: profile?.villageEn || "",
                          roadBn: profile?.roadBn || "",
                          roadEn: profile?.roadEn || "",
                          holdingBn: profile?.holdingBn || "",
                          holdingEn: profile?.holdingEn || "",
                          thana: profile?.thana || "",
                        });
                      } else {
                        setPresentDraft({ ...presentDraft, sameAsPermanent: false });
                      }
                    }}
                  />
                  <span>
                    {choose({
                      bn: "স্থায়ী ও বর্তমান ঠিকানা একই",
                      en: "Permanent and present address are the same",
                    })}
                  </span>
                </label>
                {!hasPermanentAddress && (
                  <p className="hint" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
                    {choose({
                      bn: "আগে স্থায়ী ঠিকানা থাকলে তবেই এটি নির্বাচন করা যাবে।",
                      en: "Available once a permanent address is saved on your profile.",
                    })}
                  </p>
                )}
                <div className="form-grid">
                  <label htmlFor="present-address-type">
                    {choose({ bn: "ঠিকানার ধরণ *", en: "Address type *" })}
                    <select
                      id="present-address-type"
                      value={presentDraft.addressType}
                      disabled={presentDraft.sameAsPermanent}
                      onChange={(e) =>
                        setPresentDraft({
                          ...presentDraft,
                          addressType: e.target.value as
                            | "UNION"
                            | "MUNICIPALITY"
                            | "CITY_CORPORATION",
                          geography:
                            e.target.value === "UNION"
                              ? presentDraft.geography
                              : {
                                  ...presentDraft.geography,
                                  unionCode: "",
                                  wardCode: "",
                                },
                        })
                      }
                      required={!presentDraft.sameAsPermanent}
                    >
                      <option value="CITY_CORPORATION">
                        {choose(ADDRESS_TYPE_LABELS.CITY_CORPORATION)}
                      </option>
                      <option value="MUNICIPALITY">
                        {choose(ADDRESS_TYPE_LABELS.MUNICIPALITY)}
                      </option>
                      <option value="UNION">{choose(ADDRESS_TYPE_LABELS.UNION)}</option>
                    </select>
                  </label>
                  <label htmlFor="present-ownership">
                    {choose({ bn: "মালিকানার ধরণ *", en: "Ownership type *" })}
                    <select
                      id="present-ownership"
                      value={presentDraft.ownershipType}
                      disabled={presentDraft.sameAsPermanent}
                      onChange={(e) =>
                        setPresentDraft({
                          ...presentDraft,
                          ownershipType: e.target.value as "owner" | "tenant",
                        })
                      }
                      required={!presentDraft.sameAsPermanent}
                    >
                      <option value="owner">{choose(OWNERSHIP_LABELS.owner)}</option>
                      <option value="tenant">{choose(OWNERSHIP_LABELS.tenant)}</option>
                    </select>
                  </label>
                </div>

                <div className="present-address">
                  <GeographyFields
                    prefix="present-geo"
                    value={presentDraft.geography}
                    onChange={(geography) =>
                      setPresentDraft({ ...presentDraft, geography })
                    }
                    through={presentDraft.addressType === "UNION" ? "ward" : "upazila"}
                    legend={presentAreaLabel}
                    disabled={presentDraft.sameAsPermanent}
                    required={!presentDraft.sameAsPermanent}
                  />
                </div>

                <div className="form-grid">
                  <label htmlFor="present-post-office">
                    {choose({ bn: "ডাকঘর *", en: "Post office *" })}
                    <input
                      id="present-post-office"
                      value={presentDraft.postOffice}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, postOffice: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="present-post-code">
                    {choose({ bn: "পোস্ট কোড", en: "Post code" })}
                    <input
                      id="present-post-code"
                      value={presentDraft.postCode}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, postCode: e.target.value })
                      }
                    />
                  </label>
                  <label htmlFor="present-road-bn">
                    {choose({ bn: "গ্রাম / রাস্তা (বাংলা) *", en: "Village / road (Bangla) *" })}
                    <input
                      id="present-road-bn"
                      value={presentDraft.addressBn}
                      readOnly={presentDraft.sameAsPermanent}
                      disabled={presentDraft.sameAsPermanent}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, addressBn: e.target.value })
                      }
                      required={!presentDraft.sameAsPermanent}
                      minLength={presentDraft.sameAsPermanent ? undefined : 4}
                    />
                  </label>
                  <label htmlFor="present-road-en">
                    {choose({ bn: "গ্রাম / রাস্তা (ইংরেজি)", en: "Village / road (English)" })}
                    <input
                      id="present-road-en"
                      value={presentDraft.addressEn}
                      readOnly={presentDraft.sameAsPermanent}
                      disabled={presentDraft.sameAsPermanent}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, addressEn: e.target.value })
                      }
                    />
                  </label>
                  <label htmlFor="present-village-bn">
                    {choose({ bn: "গ্রাম (বাংলা) *", en: "Village (Bangla) *" })}
                    <input
                      id="present-village-bn"
                      value={presentDraft.villageBn}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, villageBn: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="present-village-en">
                    {choose({ bn: "গ্রাম (ইংরেজি) *", en: "Village (English) *" })}
                    <input
                      id="present-village-en"
                      value={presentDraft.villageEn}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, villageEn: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="present-road-part-bn">
                    {choose({ bn: "রাস্তা (বাংলা)", en: "Road (Bangla)" })}
                    <input
                      id="present-road-part-bn"
                      value={presentDraft.roadBn}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, roadBn: e.target.value })
                      }
                      
                    />
                  </label>
                  <label htmlFor="present-road-part-en">
                    {choose({ bn: "রাস্তা (ইংরেজি)", en: "Road (English)" })}
                    <input
                      id="present-road-part-en"
                      value={presentDraft.roadEn}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, roadEn: e.target.value })
                      }
                      
                    />
                  </label>
                  <label htmlFor="present-holding-bn">
                    {choose({ bn: "হোল্ডিং নম্বর (বাংলা)", en: "Holding number (Bangla)" })}
                    <input
                      id="present-holding-bn"
                      value={presentDraft.holdingBn}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, holdingBn: e.target.value })
                      }
                      
                    />
                  </label>
                  <label htmlFor="present-holding-en">
                    {choose({ bn: "হোল্ডিং নম্বর (ইংরেজি)", en: "Holding number (English)" })}
                    <input
                      id="present-holding-en"
                      value={presentDraft.holdingEn}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, holdingEn: e.target.value })
                      }
                      
                    />
                  </label>
                  <label htmlFor="present-thana">
                    {choose({ bn: "থানা", en: "Police station (thana)" })}
                    <input
                      id="present-thana"
                      value={presentDraft.thana}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, thana: e.target.value })
                      }
                      
                    />
                  </label>
                  <label htmlFor="present-house-name">
                    {choose({ bn: "আপনার বাড়ি", en: "Your house" })}
                    <input
                      id="present-house-name"
                      value={presentDraft.houseName}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, houseName: e.target.value })
                      }
                      
                    />
                  </label>
                  <label htmlFor="present-house-known-as">
                    {choose({ bn: "বাড়ি কি নামে পরিচিত", en: "What is the house known as" })}
                    <input
                      id="present-house-known-as"
                      value={presentDraft.houseKnownAs}
                      onChange={(e) =>
                        setPresentDraft({ ...presentDraft, houseKnownAs: e.target.value })
                      }
                      
                    />
                  </label>
                </div>
                {error && (
                  <p className="error" role="alert">
                    {tx(error)}
                  </p>
                )}
              </div>
              <div className="cp-modal-foot">
                <button type="button" className="secondary" onClick={() => setModal(null)}>
                  {choose({ bn: "বাতিল", en: "Cancel" })}
                </button>
                <button type="submit" disabled={busy}>
                  {busy ? t("Saving…") : choose({ bn: "সংরক্ষণ করুন", en: "Save changes" })}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tab 4 Modal: Education (6 fields only) */}
      {modal === "education" && (
        <div className="cp-modal-backdrop" role="presentation" onClick={() => setModal(null)}>
          <div
            ref={modalRef}
            className="cp-modal narrow"
            role="dialog"
            aria-modal="true"
            aria-label={choose({ bn: "শিক্ষাগত যোগ্যতা যোগ", en: "Add education" })}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cp-modal-head">
              <h3>
                {eduEditId
                  ? choose({ bn: "শিক্ষাগত যোগ্যতা সম্পাদনা", en: "Edit education" })
                  : choose({ bn: "শিক্ষাগত যোগ্যতা যোগ করুন", en: "Add education" })}
              </h3>
              <button type="button" className="text-button" aria-label={choose({ bn: "বন্ধ করুন", en: "Close" })} onClick={() => setModal(null)}>
                ✕
              </button>
            </div>
            <form onSubmit={saveEducationModal}>
              <div className="cp-modal-body">
                <div className="form-grid">
                  <label htmlFor="edu-exam">
                    {choose({ bn: "পরীক্ষার নাম *", en: "Exam name *" })}
                    <input
                      id="edu-exam"
                      value={eduDraft.examName}
                      onChange={(e) => setEduDraft({ ...eduDraft, examName: e.target.value })}
                      required
                    />
                  </label>
                  <label htmlFor="edu-board">
                    {choose({ bn: "বোর্ড/বিশ্ববিদ্যালয় *", en: "Board / University *" })}
                    <input
                      id="edu-board"
                      value={eduDraft.boardUniversity}
                      onChange={(e) =>
                        setEduDraft({ ...eduDraft, boardUniversity: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="edu-year">
                    {choose({ bn: "পাশের সন *", en: "Passing year *" })}
                    <input
                      id="edu-year"
                      value={eduDraft.passingYear}
                      onChange={(e) => setEduDraft({ ...eduDraft, passingYear: e.target.value })}
                      placeholder="2018"
                      required
                    />
                  </label>
                  <label htmlFor="edu-reg">
                    {choose({ bn: "রেজি. নং", en: "Registration no." })}
                    <input
                      id="edu-reg"
                      value={eduDraft.regNo}
                      onChange={(e) => setEduDraft({ ...eduDraft, regNo: e.target.value })}
                    />
                  </label>
                  <label htmlFor="edu-roll">
                    {choose({ bn: "রোল নং", en: "Roll no." })}
                    <input
                      id="edu-roll"
                      value={eduDraft.rollNo}
                      onChange={(e) => setEduDraft({ ...eduDraft, rollNo: e.target.value })}
                    />
                  </label>
                  <label htmlFor="edu-result">
                    {choose({ bn: "ফলাফল *", en: "Result *" })}
                    <input
                      id="edu-result"
                      value={eduDraft.result}
                      onChange={(e) => setEduDraft({ ...eduDraft, result: e.target.value })}
                      required
                    />
                  </label>
                </div>
                {error && (
                  <p className="error" role="alert">
                    {tx(error)}
                  </p>
                )}
              </div>
              <div className="cp-modal-foot">
                <button type="button" className="secondary" onClick={() => setModal(null)}>
                  {choose({ bn: "বাতিল", en: "Cancel" })}
                </button>
                <button type="submit" disabled={busy}>
                  {busy ? t("Saving…") : choose({ bn: "সংরক্ষণ করুন", en: "Save" })}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tab 5 Modal: Work history (4 fields only) */}
      {modal === "work" && (
        <div className="cp-modal-backdrop" role="presentation" onClick={() => setModal(null)}>
          <div
            ref={modalRef}
            className="cp-modal narrow"
            role="dialog"
            aria-modal="true"
            aria-label={choose({ bn: "কর্মক্ষেত্রের ইতিহাস যোগ", en: "Add work history" })}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cp-modal-head">
              <h3>
                {workEditId
                  ? choose({ bn: "কর্মক্ষেত্রের ইতিহাস সম্পাদনা", en: "Edit work history" })
                  : choose({ bn: "কর্মক্ষেত্রের ইতিহাস যোগ করুন", en: "Add work history" })}
              </h3>
              <button type="button" className="text-button" aria-label={choose({ bn: "বন্ধ করুন", en: "Close" })} onClick={() => setModal(null)}>
                ✕
              </button>
            </div>
            <form onSubmit={saveWorkModal}>
              <div className="cp-modal-body">
                <div className="form-grid">
                  <label htmlFor="work-org">
                    {choose({ bn: "প্রতিষ্ঠানের নাম *", en: "Organization name *" })}
                    <input
                      id="work-org"
                      value={workDraft.organizationName}
                      onChange={(e) =>
                        setWorkDraft({ ...workDraft, organizationName: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="work-designation">
                    {choose({ bn: "পদবী *", en: "Designation *" })}
                    <input
                      id="work-designation"
                      value={workDraft.designation}
                      onChange={(e) =>
                        setWorkDraft({ ...workDraft, designation: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="work-joining">
                    {choose({ bn: "যোগদানের তারিখ *", en: "Joining date *" })}
                    <input
                      id="work-joining"
                      type="date"
                      value={workDraft.joiningDate}
                      onChange={(e) =>
                        setWorkDraft({ ...workDraft, joiningDate: e.target.value })
                      }
                      required
                    />
                  </label>
                  <label htmlFor="work-status">
                    {choose({ bn: "চাকুরীর অবস্থা *", en: "Job status *" })}
                    <input
                      id="work-status"
                      value={workDraft.jobStatus}
                      onChange={(e) => setWorkDraft({ ...workDraft, jobStatus: e.target.value })}
                      placeholder={choose({ bn: "যেমন: চলমান / প্রাক্তন", en: "e.g. Active / Former" })}
                      required
                    />
                  </label>
                </div>
                {error && (
                  <p className="error" role="alert">
                    {tx(error)}
                  </p>
                )}
              </div>
              <div className="cp-modal-foot">
                <button type="button" className="secondary" onClick={() => setModal(null)}>
                  {choose({ bn: "বাতিল", en: "Cancel" })}
                </button>
                <button type="submit" disabled={busy}>
                  {busy ? t("Saving…") : choose({ bn: "সংরক্ষণ করুন", en: "Save" })}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        danger
        busy={busy}
        title={{
          bn: confirmDelete?.kind === "education" ? "শিক্ষাগত তথ্য মুছবেন?" : "কর্মক্ষেত্রের তথ্য মুছবেন?",
          en: confirmDelete?.kind === "education" ? "Delete education record?" : "Delete work history record?",
        }}
        message={{
          bn: `আপনি কি নিশ্চিতভাবে "${confirmDelete?.label ?? ""}" তথ্যটি মুছে ফেলতে চান?`,
          en: `Are you sure you want to permanently remove "${confirmDelete?.label ?? ""}"?`,
        }}
        confirmLabel={{ bn: "হ্যাঁ, মুছুন", en: "Delete" }}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          if (!target) return;
          if (target.kind === "education") void deleteEducation(target.id);
          else void deleteWork(target.id);
        }}
      />
    </div>
  );
}
