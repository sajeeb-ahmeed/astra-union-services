/**
 * REG-UX Phase 1 — one-screen citizen signup (design note §2.1, guide §6).
 *
 * Three required typed fields (name, mobile, password) + optional email + optional
 * photo (ঐচ্ছিক). Home-office model (owner decision, 30 Nov 2026): registration
 * never asks for an office — the citizen's office is the union in their permanent
 * address, completed in the profile and resolved server-side. Everything else
 * (second-script name, date of birth, address, ward) is asked at the first
 * application — never here.
 *
 * Errors are shown at the field they belong to (EMAIL_TAKEN / IDENTIFIER_TAKEN carry
 * `error.field`; zod issues carry a path), with a sign-in affordance for a taken
 * email or mobile. Nothing the citizen typed is cleared on an error except the
 * password field when the account was not created.
 */
import React, { useEffect, useId, useRef, useState } from "react";
import { adoptSession, api, errorCode, fieldErrors } from "./api.js";
import { randomUUID } from "./uuid.js";
import { IMAGE_ACCEPT, readImageUpload } from "./photo-upload.js";
import "./short-signup.css";

type Photo = { mimeType: "image/png" | "image/jpeg"; base64: string; preview: string };
export type ShortSignupResult = { signInWith: "email" | "mobile"; identifier: string };
const SIGNUP_OTP_SESSION_KEY = "du:signup-otp-session";
const asciiDigits = (value: string) =>
  value.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

function getSignupOtpSessionKey(): string {
  try {
    const existing = sessionStorage.getItem(SIGNUP_OTP_SESSION_KEY);
    if (existing && /^[A-Za-z0-9_-]{16,80}$/.test(existing)) return existing;
    const created = randomUUID();
    sessionStorage.setItem(SIGNUP_OTP_SESSION_KEY, created);
    return created;
  } catch {
    return randomUUID();
  }
}

function readPhoto(file: File): Promise<Photo> {
  return readImageUpload(file, {
    typeError: "শুধু JPG, JPEG বা PNG ছবি দিন। / Use a JPG, JPEG or PNG photo.",
    sizeError: "ছবির আকার ২ MB-এর কম হতে হবে। / The photo must be under 2 MB.",
    readError: "ছবিটি পড়া যায়নি। / The photo could not be read.",
  });
}

export function ShortSignupForm({
  onRegistered,
  onSignIn,
  choose,
}: {
  onRegistered: (result: ShortSignupResult) => void;
  onSignIn: (identifier?: string) => void;
  choose: (text: { bn: string; en: string }) => string;
}) {
  const id = useId();
  const [form, setForm] = useState({ name: "", mobile: "", password: "", email: "", nid: "", birthReg: "" });
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pageError, setPageError] = useState("");
  const [taken, setTaken] = useState<"email" | "mobile" | null>(null);
  const [working, setWorking] = useState(false);
  // R23 OTP-FIRST REGISTRATION: for BOTH mobile-only AND email+mobile paths,
  // validate inputs via /auth/signup/precheck, send a 6-digit code via
  // /auth/otp/signup, verify the code via /auth/otp/verify, and ONLY THEN
  // create the account with POST /auth/signup carrying the verified otpToken.
  const [pending, setPending] = useState<{
    name: string;
    mobile: string;
    password: string;
    email?: string;
    nid?: string;
    birthReg?: string;
    photo?: { mimeType: Photo["mimeType"]; base64: string };
    result: ShortSignupResult;
  } | null>(null);
  const [otpChallenge, setOtpChallenge] = useState<string | null>(null);
  const [previousChallengeToken, setPreviousChallengeToken] = useState<string | null>(null);
  const [sessionKey] = useState(() => getSignupOtpSessionKey());
  const [otpCode, setOtpCode] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpWaitUntil, setOtpWaitUntil] = useState(0);
  const [otpNow, setOtpNow] = useState(Date.now());
  const [returnFocusField, setReturnFocusField] = useState<"mobile" | "name" | null>(null);
  useEffect(() => {
    if (!pending || otpWaitUntil <= Date.now()) return;
    const timer = setInterval(() => setOtpNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending, otpWaitUntil]);
  const refs = {
    name: useRef<HTMLInputElement>(null),
    mobile: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    nid: useRef<HTMLInputElement>(null),
    birthReg: useRef<HTMLInputElement>(null),
    photo: useRef<HTMLInputElement>(null),
  };
  const fieldOrder = ["name", "mobile", "password", "email", "nid", "birthReg", "photo"] as const;
  useEffect(() => {
    if (pending || !returnFocusField) return;
    const target = refs[returnFocusField].current;
    setReturnFocusField(null);
    if (target) {
      target.focus();
      if (typeof target.select === "function") target.select();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, returnFocusField]);
  // Focus the first field the server (or the browser) found wrong.
  const [focusNext, setFocusNext] = useState(false);
  useEffect(() => {
    if (!focusNext) return;
    setFocusNext(false);
    const first = fieldOrder.find((key) => errors[key]);
    if (first) refs[first].current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNext, errors]);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((previous) => ({ ...previous, [key]: e.target.value }));
    if (errors[key]) setErrors(({ [key]: _drop, ...rest }) => rest);
    if (taken === key) setTaken(null);
  };
  const describe = (key: string, hint?: string) =>
    [errors[key] ? `signup-${key}-error` : "", hint ? `signup-${key}-hint` : ""].filter(Boolean).join(" ") ||
    undefined;
  const fieldError = (key: string) =>
    errors[key] ? (
      <p className="du-field-error" id={`signup-${key}-error`} role="alert">
        {errors[key]}
        {taken === key && (
          <>
            {" "}
            <button
              type="button"
              className="text-button"
              onClick={() => onSignIn(key === "email" ? form.email.trim() : asciiDigits(form.mobile.trim()))}
            >
              {choose({ bn: "সাইন ইন করুন", en: "Sign in" })}
            </button>
          </>
        )}
      </p>
    ) : null;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setWorking(true);
    setPageError("");
    setErrors({});
    setTaken(null);
    const mobileInput = asciiDigits(form.mobile.trim());
    const emailInput = form.email.trim();
    const nidInput = asciiDigits(form.nid.trim());
    const birthRegInput = asciiDigits(form.birthReg.trim());
    const payloadDraft = {
      name: form.name.trim(),
      mobile: mobileInput,
      password: form.password,
      ...(emailInput ? { email: emailInput } : {}),
      ...(nidInput ? { nid: nidInput } : {}),
      ...(birthRegInput ? { birthReg: birthRegInput } : {}),
      ...(photo ? { photo: { mimeType: photo.mimeType, base64: photo.base64 } } : {}),
    };
    try {
      const check: any = await api("/auth/signup/precheck", "POST", payloadDraft);
      const canonicalMobile = String(check?.mobile || mobileInput);
      const otpRes: any = await api("/auth/otp/signup", "POST", {
        mobile: canonicalMobile,
        sessionKey,
        ...(previousChallengeToken ? { previousChallengeToken } : {}),
      });
      const result: ShortSignupResult = emailInput
        ? { signInWith: "email", identifier: emailInput.toLowerCase() }
        : { signInWith: "mobile", identifier: canonicalMobile };
      setPending({ ...payloadDraft, mobile: canonicalMobile, result });
      setPreviousChallengeToken(null);
      setOtpChallenge(String(otpRes.challengeToken));
      setOtpCode("");
      setOtpError("");
      setOtpMessage(
        choose({
          bn: "আপনার মোবাইলে ৬ অঙ্কের যাচাইকরণ কোড পাঠানো হয়েছে।",
          en: "A 6-digit verification code has been sent to your mobile.",
        }),
      );
      setOtpWaitUntil(Date.now() + (otpRes.resendAfterSeconds ?? 60) * 1000);
      setOtpNow(Date.now());
    } catch (error) {
      const mapped = fieldErrors(error);
      const code = errorCode(error);
      if (code === "EMAIL_TAKEN") setTaken("email");
      if (code === "IDENTIFIER_TAKEN") setTaken("mobile");
      if (Object.keys(mapped).length) {
        setErrors(mapped);
        setFocusNext(true);
      } else setPageError((error as Error).message);
      setForm((previous) => ({ ...previous, password: "" }));
    } finally {
      setWorking(false);
    }
  }

  const returnToEdit = (focus: "mobile" | "name") => {
    if (otpChallenge) setPreviousChallengeToken(otpChallenge);
    setPending(null);
    setOtpChallenge(null);
    setOtpCode("");
    setOtpError("");
    setOtpMessage("");
    setReturnFocusField(focus);
  };

  // R23 OTP-FIRST: verify code first; only create account when OTP succeeds.
  if (pending) {
    const otpWait = Math.max(0, Math.ceil((otpWaitUntil - otpNow) / 1000));
    return (
      <section className="du-short-signup" aria-labelledby="signup-verify-title">
        <h2 id="signup-verify-title">{choose({ bn: "মোবাইল নম্বর যাচাই করুন", en: "Verify your mobile number" })}</h2>
        <p>
          {choose({
            bn: "অ্যাকাউন্ট তৈরি সম্পন্ন করতে আপনার মোবাইল নম্বরে পাঠানো ৬ অঙ্কের যাচাইকরণ কোড দিন। কোড যাচাই ছাড়া অ্যাকাউন্ট তৈরি হবে না।",
            en: "Enter the 6-digit verification code sent to your mobile number to complete registration. No account is created until the code is verified.",
          })}
        </p>
        <p className="hint" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
          <span>
            {choose({ bn: "মোবাইল: ", en: "Mobile: " })}
            <strong>{pending.mobile}</strong>
          </span>
          <button
            type="button"
            className="text-button"
            data-testid="signup-change-number"
            onClick={() => returnToEdit("mobile")}
          >
            {choose({
              bn: "ভুল নম্বর? নম্বর পরিবর্তন করুন",
              en: "Wrong number? Change number",
            })}
          </button>
        </p>
        <div className="mobile-otp-send">
          <button
            type="button"
            className="secondary"
            disabled={otpBusy || otpWait > 0}
            onClick={async () => {
              setOtpBusy(true);
              setOtpError("");
              setOtpMessage("");
              try {
                const r: any = await api("/auth/otp/signup", "POST", {
                  mobile: pending.mobile,
                  sessionKey,
                  ...(otpChallenge ? { previousChallengeToken: otpChallenge } : {}),
                });
                setOtpChallenge(r.challengeToken);
                setOtpWaitUntil(Date.now() + (r.resendAfterSeconds ?? 60) * 1000);
                setOtpNow(Date.now());
                setOtpMessage(choose({ bn: "নতুন কোড পাঠানো হয়েছে।", en: "New code sent." }));
              } catch (error) {
                setOtpError((error as Error).message);
              } finally {
                setOtpBusy(false);
              }
            }}
          >
            {otpWait > 0
              ? choose({ bn: `আবার পাঠান (${otpWait} সে.)`, en: `Resend (${otpWait}s)` })
              : choose({ bn: "আবার কোড পাঠান", en: "Resend code" })}
          </button>
        </div>
        {otpChallenge && (
          <>
            <label htmlFor="signup-verify-code">
              {choose({ bn: "৬ অঙ্কের কোড", en: "6-digit code" })}
              <input
                id="signup-verify-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otpCode}
                onChange={(e) => {
                  setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                  if (otpError) setOtpError("");
                }}
              />
            </label>
            <div className="actions">
              <button
                type="button"
                className="du-btn-primary"
                disabled={otpBusy || otpCode.length !== 6}
                onClick={async () => {
                  setOtpBusy(true);
                  setOtpError("");
                  setOtpMessage("");
                  try {
                    await api("/auth/otp/verify", "POST", {
                      challengeToken: otpChallenge,
                      code: otpCode,
                    });
                    await api("/auth/signup", "POST", {
                      name: pending.name,
                      mobile: pending.mobile,
                      password: pending.password,
                      ...(pending.email ? { email: pending.email } : {}),
                      ...(pending.nid ? { nid: pending.nid } : {}),
                      ...(pending.birthReg ? { birthReg: pending.birthReg } : {}),
                      ...(pending.photo ? { photo: pending.photo } : {}),
                      otpToken: otpChallenge,
                    });
                    try {
                      const session: any = await api(
                        "/auth/login",
                        "POST",
                        pending.result.signInWith === "email"
                          ? { email: pending.result.identifier, password: pending.password }
                          : { identifierType: "mobile", identifier: pending.mobile, password: pending.password },
                      );
                      if (session?.user?.id && !session.mfaRequired) {
                        adoptSession(session);
                        history.replaceState({}, "", "/");
                        window.dispatchEvent(new CustomEvent("astra:session-changed"));
                        return;
                      }
                    } catch {
                      // Fall through to the manual sign-in hand-over below.
                    }
                    onRegistered(pending.result);
                  } catch (error) {
                    setOtpError((error as Error).message);
                  } finally {
                    setOtpBusy(false);
                  }
                }}
              >
                {choose({ bn: "যাচাই করুন ও অ্যাকাউন্ট তৈরি করুন", en: "Verify and create account" })}
              </button>
            </div>
          </>
        )}
        {otpError && (
          <p role="alert" className="du-field-error" data-testid="signup-otp-error">
            {otpError}
          </p>
        )}
        {otpMessage && <p role="status">{otpMessage}</p>}
        <p>
          <button
            type="button"
            className="text-button"
            onClick={() => returnToEdit("name")}
          >
            {choose({ bn: "তথ্য পরিবর্তন করুন", en: "Back to edit details" })}
          </button>
        </p>
      </section>
    );
  }

  return (
    <form className="du-short-signup" onSubmit={submit} noValidate={false}>
      <div className="du-signup-fields">
        <label htmlFor={"signup-name"}>
          <span className="du-label-text">
            {choose({ bn: "আপনার নাম", en: "Your name" })} <span className="du-required" aria-hidden="true">*</span>
          </span>
          <input
            ref={refs.name}
            id={"signup-name"}
            name="name"
            required
            minLength={2}
            maxLength={120}
            autoComplete="name"
            value={form.name}
            onChange={set("name")}
            aria-invalid={!!errors.name}
            aria-describedby={describe("name", "hint")}
          />
          <small id={"signup-name-hint"} className="hint">
            {choose({
              bn: "বাংলা বা ইংরেজি — যেকোনো একটিতে লিখুন।",
              en: "In Bangla or English — either is fine.",
            })}
          </small>
          {fieldError("name")}
        </label>

        <label htmlFor={"signup-mobile"}>
          <span className="du-label-text">
            {choose({ bn: "মোবাইল নম্বর", en: "Mobile number" })} <span className="du-required" aria-hidden="true">*</span>
          </span>
          <input
            ref={refs.mobile}
            id={"signup-mobile"}
            name="mobile"
            type="tel"
            inputMode="numeric"
            required
            maxLength={14}
            placeholder="01XXXXXXXXX"
            autoComplete="tel-national"
            value={form.mobile}
            onChange={set("mobile")}
            aria-invalid={!!errors.mobile}
            aria-describedby={describe("mobile", "hint")}
          />
          <small id={"signup-mobile-hint"} className="hint">
            {choose({
              bn: "এই মোবাইল নম্বর দিয়ে সাইন ইন করতে চাইলে নিবন্ধনের পর ৬ ডিজিটের কোড যাচাই সম্পন্ন করতে হবে।",
              en: "To sign in with this mobile number, complete the 6-digit verification code step after creating the account.",
            })}
          </small>
          {fieldError("mobile")}
        </label>

        <label htmlFor={"signup-password"}>
          <span className="du-label-text">
            {choose({ bn: "পাসওয়ার্ড", en: "Password" })} <span className="du-required" aria-hidden="true">*</span>
          </span>
          <span className="du-password-row">
            <input
              ref={refs.password}
              id={"signup-password"}
              name="password"
              type={showPassword ? "text" : "password"}
              required
              minLength={6}
              maxLength={18}
              autoComplete="new-password"
              value={form.password}
              onChange={set("password")}
              aria-invalid={!!errors.password}
              aria-describedby={describe("password", "hint")}
            />
            <button
              type="button"
              className="secondary du-password-toggle"
              aria-pressed={showPassword}
              aria-controls={"signup-password"}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? choose({ bn: "লুকান", en: "Hide" }) : choose({ bn: "দেখুন", en: "Show" })}
            </button>
          </span>
          <small id={"signup-password-hint"} className="hint">
            {choose({ bn: "৬–১৮ অক্ষর।", en: "6 to 18 characters." })}
          </small>
          {fieldError("password")}
        </label>

        <label htmlFor={"signup-email"}>
          <span className="du-label-text">
            {choose({ bn: "ইমেইল", en: "Email" })}{" "}
            <span className="du-optional">({choose({ bn: "ঐচ্ছিক", en: "optional" })})</span>
          </span>
          <input
            ref={refs.email}
            id={"signup-email"}
            name="email"
            type="email"
            maxLength={150}
            autoComplete="email"
            value={form.email}
            onChange={set("email")}
            aria-invalid={!!errors.email}
            aria-describedby={describe("email", "hint")}
          />
          <small id={"signup-email-hint"} className="hint">
            {choose({
              bn: "থাকলে দিন — পাসওয়ার্ড ভুলে গেলে কাজে লাগবে।",
              en: "If you have one — it helps if you forget your password.",
            })}
          </small>
          {fieldError("email")}
        </label>

        <label htmlFor={"signup-nid"}>
          <span className="du-label-text">
            {choose({ bn: "জাতীয় পরিচয়পত্র নম্বর (NID)", en: "National ID number (NID)" })}{" "}
            <span className="du-optional">({choose({ bn: "ঐচ্ছিক", en: "optional" })})</span>
          </span>
          <input
            ref={refs.nid}
            id={"signup-nid"}
            name="nid"
            inputMode="numeric"
            maxLength={25}
            placeholder={choose({ bn: "১০, ১৩ বা ১৭ সংখ্যার NID নম্বর", en: "10, 13 or 17 digit NID number" })}
            value={form.nid}
            onChange={set("nid")}
            aria-invalid={!!errors.nid}
            aria-describedby={describe("nid", "hint")}
          />
          <small id={"signup-nid-hint"} className="hint">
            {choose({
              bn: "না দিলেও নিবন্ধন হবে — পরে প্রোফাইলেও যোগ করা যাবে।",
              en: "Optional at signup — you can also add or update it later in your profile.",
            })}
          </small>
          {fieldError("nid")}
        </label>

        <label htmlFor={"signup-birth-reg"}>
          <span className="du-label-text">
            {choose({ bn: "জন্ম নিবন্ধন নম্বর", en: "Birth registration number" })}{" "}
            <span className="du-optional">({choose({ bn: "ঐচ্ছিক", en: "optional" })})</span>
          </span>
          <input
            ref={refs.birthReg}
            id={"signup-birth-reg"}
            name="birthReg"
            inputMode="numeric"
            maxLength={25}
            placeholder={choose({ bn: "১৭ সংখ্যার জন্ম নিবন্ধন নম্বর", en: "17-digit birth registration number" })}
            value={form.birthReg}
            onChange={set("birthReg")}
            aria-invalid={!!errors.birthReg}
            aria-describedby={describe("birthReg", "hint")}
          />
          <small id={"signup-birth-reg-hint"} className="hint">
            {choose({
              bn: "থাকলে দিন; না দিলেও অ্যাকাউন্ট খুলবে।",
              en: "Optional — leave blank if not available yet.",
            })}
          </small>
          {fieldError("birthReg")}
        </label>

        <div className="du-signup-photo">
          <label htmlFor={"signup-photo"}>
            {choose({ bn: "আপনার ছবি", en: "Your photo" })}{" "}
            <span className="du-optional">({choose({ bn: "ঐচ্ছিক", en: "optional" })})</span>
          </label>
          <div className="du-signup-photo-row">
            {photo ? (
              <img src={photo.preview} alt={choose({ bn: "নির্বাচিত ছবি", en: "Selected photo" })} />
            ) : (
              <span className="du-signup-photo-empty" aria-hidden="true" />
            )}
            <div>
              <input
                ref={refs.photo}
                id={"signup-photo"}
                type="file"
                accept={IMAGE_ACCEPT}
                aria-invalid={!!errors.photo}
                aria-describedby={describe("photo", "hint")}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  setErrors(({ photo: _drop, ...rest }) => rest);
                  if (!file) return setPhoto(null);
                  try {
                    setPhoto(await readPhoto(file));
                  } catch (error) {
                    setPhoto(null);
                    e.target.value = "";
                    setErrors((previous) => ({ ...previous, photo: (error as Error).message }));
                  }
                }}
              />
              {photo && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setPhoto(null);
                    if (refs.photo.current) refs.photo.current.value = "";
                  }}
                >
                  {choose({ bn: "ছবি সরান", en: "Remove photo" })}
                </button>
              )}
              <small id={"signup-photo-hint"} className="hint">
                {choose({
                  bn: "JPG, JPEG বা PNG, ২ MB পর্যন্ত। না দিলেও অ্যাকাউন্ট খুলবে; পরে বদলানো যাবে।",
                  en: "JPG, JPEG or PNG up to 2 MB. Skipping it never blocks your account; you can change it later.",
                })}
              </small>
              {fieldError("photo")}
            </div>
          </div>
        </div>
      </div>

      {pageError && (
        <p className="notice error" role="alert">
          {pageError}
        </p>
      )}
      <p className="du-signup-later hint">
        {choose({
          bn: "জন্ম তারিখ ও ঠিকানা এখন লাগবে না — প্রথম আবেদনের সময় চাওয়া হবে।",
          en: "Date of birth and address are not needed now — they are asked at your first application.",
        })}
      </p>
      <div className="registration-actions">
        <button type="submit" className="du-btn-primary" disabled={working}>
          {working
            ? choose({ bn: "অ্যাকাউন্ট খোলা হচ্ছে…", en: "Creating account…" })
            : choose({ bn: "অ্যাকাউন্ট খুলুন", en: "Create account" })}
        </button>
        <span>
          {choose({ bn: "আগে নিবন্ধন করেছেন?", en: "Already registered?" })}{" "}
          <button type="button" className="text-button" onClick={() => onSignIn()}>
            {choose({ bn: "সাইন ইন করুন", en: "Sign in" })}
          </button>
        </span>
      </div>
    </form>
  );
}
