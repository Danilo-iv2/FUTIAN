export type LegalDocType = "terms" | "privacy";

export interface LegalSection {
  heading: string;
  body: string;
}

export interface LegalDocument {
  title: string;
  subtitle: string;
  lastUpdated: string;
  sections: LegalSection[];
}

export const FUTIAN_INDEPENDENT_DISCLAIMER =
  "FUTIAN (Federal University of Technology Intelligent Assistant Network) is an independent, student-built software platform created outside the university to assist students. It is NOT an official project of, and is NOT owned, controlled, funded, or endorsed by, the Federal University of Technology, Ikot Abasi (FUTIA).";

export const FUTIAN_LEGAL_DOCS: Record<LegalDocType, LegalDocument> = {
  terms: {
    title: "Terms of Use",
    subtitle: "Federal University of Technology Intelligent Assistant Network (FUTIAN)",
    lastUpdated: "January 2027",
    sections: [
      {
        heading: "1. Independent Platform — Not Affiliated with FUTIA",
        body:
          "FUTIAN is an independent student-built platform developed outside the school strictly to assist students with study tools, campus information, and AI support. FUTIAN is not an official university portal, does not represent the Federal University of Technology, Ikot Abasi (FUTIA) administration, and does not replace official school channels such as portal.futia.edu.ng or futia.edu.ng.",
      },
      {
        heading: "2. AI Assistant & Information Accuracy",
        body:
          "Responses from the FUTIAN AI assistant, as well as campus updates and study tips, are provided for general educational assistance only. AI can occasionally make mistakes or have outdated information. Always verify official academic deadlines, exam timetables, school fees, registration rules, and official memos directly with your department or the official FUTIA portal.",
      },
      {
        heading: "3. Library & Study Materials",
        body:
          "Materials uploaded to the FUTIAN Library (past questions, notes, documents, images, audio, and videos) are intended solely for personal academic study. Contributors must not upload unlawful, harmful, or unauthorized copyrighted works. If you are a rights holder and believe any material should be removed, contact hellofutian@gmail.com for prompt takedown.",
      },
      {
        heading: "4. Optional Premium Subscription",
        body:
          "FUTIAN may offer optional paid Premium features to help cover server hosting, AI compute, storage, and ongoing platform development. Any Premium subscription fee is paid strictly to FUTIAN as an independent digital service — it is NOT a university fee, tuition, or departmental due, and is never mandatory for your studies or official school registration.",
      },
      {
        heading: "5. Sponsored Content & Advertisements",
        body:
          "Approved advertisements displayed on FUTIAN are reviewed before publishing to help keep the platform sustainable. Displaying an ad does not mean FUTIAN or the university endorses the advertiser's product or service. Always exercise your own judgment when clicking external links or transacting with third-party advertisers.",
      },
      {
        heading: "6. Student Identity Verification & One-Account Policy",
        body:
          "To prevent duplicate or fraudulent accounts and keep free student limits fair for everyone, FUTIAN limits each student to one verified account tied to their unique registration number. During sign-up (or when requesting sensitive profile edits such as School or Department), you voluntarily upload a FUTIA Student ID card photo, portal profile screenshot, or digital school fee receipt (PDF or image) for automated real-time AI verification. By uploading a document, you confirm that it genuinely belongs to you and consent to automated AI inspection strictly to verify document authenticity and match your registration number. Submitting forged, handwritten, altered, or another student's documents is strictly prohibited and may result in permanent account suspension. FUTIAN performs this check independently as a software platform and does not verify records with or represent the FUTIA administration.",
      },
      {
        heading: "7. FUTIAN Ad Center & Sponsored Content",
        body:
          "Businesses, student brands, and event organizers may purchase sponsored placements (Sidebar Card, Post-Welcome Modal, or Both Slots) through the FUTIAN Ad Center. All paid campaigns are reviewed by the Admin before going live, and the paid duration countdown begins upon approval. Fraudulent, adult, illegal, spam, or misleading ads — or ads impersonating FUTIA officials — are prohibited and may be rejected or paused. If a paid ad is rejected during review, the advertiser may edit and resubmit it for free re-review without paying again. Sponsored ads are hidden automatically for active Premium members.",
      },
      {
        heading: "8. Acceptable Use & Account Security",
        body:
          "You are responsible for keeping your account password secure and for using FUTIAN respectfully. Abuse, spam, impersonation, automated scraping, or attempts to disrupt the platform may result in account suspension or removal.",
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    subtitle: "How FUTIAN handles your student profile and data",
    lastUpdated: "January 2027",
    sections: [
      {
        heading: "1. We Do Not Sell Your Personal Data",
        body:
          "FUTIAN does NOT sell, rent, or trade student personal information to advertisers, data brokers, or any third party. Your personal details are never handed over to advertisers.",
      },
      {
        heading: "2. Information You Provide & Why We Use It",
        body:
          "When you create an account, you provide your name, email address, date of birth, school/faculty, department, year of admission, level, and registration number. We use this information strictly to run your account and personalize your experience (for example, powering the 'For You' filters in Library and Updates and tailoring AI answers to your department and level).",
      },
      {
        heading: "3. Student Verification Documents (Zero-Storage Policy)",
        body:
          "When you upload a FUTIA Student ID card photo, portal profile screenshot, or digital school fee receipt (PDF/image) to verify your account or sensitive profile changes, the file is transmitted securely over HTTPS, inspected in memory by our automated AI verification service strictly to confirm document authenticity and match your registration number, and IMMEDIATELY discarded once the check finishes. FUTIAN does NOT store, archive, log, or share your ID card, portal screenshot, receipt image/PDF, passport photograph, or payment/bursary financial details.",
      },
      {
        heading: "4. Advertising, Ad Center & Privacy",
        body:
          "Ads displayed on FUTIAN are general admin-approved placements purchased through the FUTIAN Ad Center. Advertisers only see aggregate view (impression) and click counts for their own campaigns — they never receive your name, email, registration number, chat history, or private account details.",
      },
      {
        heading: "5. Storage, Control & Data Deletion",
        body:
          "You remain in full control of your data. From Settings and More, you can edit your profile at any time, export or delete your chat history, or permanently delete your account. Signed-in student profiles, chat history, and update read status are stored securely in Supabase Cloud.",
      },
      {
        heading: "6. Policy Updates & Contact",
        body:
          "As FUTIAN grows (including cloud database sync, Contributor Hub, Ad Center, and Premium subscriptions), we will keep this Privacy Policy updated to reflect how each feature handles data. For any privacy questions or removal requests, email hellofutian@gmail.com.",
      },
    ],
  },
};
