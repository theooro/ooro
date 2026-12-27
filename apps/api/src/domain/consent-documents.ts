/**
 * Consent wording, versioned in source control.
 *
 * DRAFT: none of this wording or any retention period has had legal approval.
 * To change wording add a new `version`; drivers are then asked again. To
 * release it, legal approval must be recorded here by setting `status` to
 * 'APPROVED' and `retentionPolicyApproved` to true in the same reviewed change.
 * There is deliberately no environment variable that skips this.
 */
export const CONSENT_PURPOSES = ['LOCATION', 'DATA_PROCESSING'] as const
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number]
export const CONSENT_LOCALES = ['en', 'kn', 'te', 'hi'] as const
export type ConsentLocale = (typeof CONSENT_LOCALES)[number]

export const retentionPolicyApproved: boolean = false

/**
 * When the consent below becomes mandatory in production, as an ISO date and time. Null until then:
 * duty keeps the earlier permission rule, so that approving wording cannot lock out drivers who have
 * not yet installed an app that can ask for it. Set it only after that app has been rolled out.
 * An explicit withdrawal is honoured whether or not this is set.
 */
export const consentEnforcedFrom: string | null = null

export type ConsentDocument = {
  version: number
  status: 'DRAFT' | 'APPROVED'
  text: Record<ConsentLocale, { title: string; body: string }>
}

export const CONSENT_DOCUMENTS: Record<ConsentPurpose, ConsentDocument> = {
  LOCATION: {
    version: 1,
    status: 'DRAFT',
    text: {
      en: {
        title: 'Location while on duty',
        body: 'While you are on duty, OORO collects your phone’s location, including in the background with a visible notification. It is used to verify rides, decide which advertising can play and record your duty. Collection stops when you end duty. You can withdraw this consent at any time; that ends your duty, and you cannot start duty again until you consent. How long location records are kept has not yet been decided.',
      },
      kn: {
        title: 'ಡ್ಯೂಟಿಯಲ್ಲಿರುವಾಗ ಸ್ಥಳ ಮಾಹಿತಿ',
        body: 'ನೀವು ಡ್ಯೂಟಿಯಲ್ಲಿರುವಾಗ, OORO ನಿಮ್ಮ ಫೋನ್‌ನ ಸ್ಥಳವನ್ನು ಸಂಗ್ರಹಿಸುತ್ತದೆ; ಕಾಣುವ ಅಧಿಸೂಚನೆಯೊಂದಿಗೆ ಹಿನ್ನೆಲೆಯಲ್ಲಿಯೂ ಸಂಗ್ರಹಿಸುತ್ತದೆ. ಸವಾರಿಗಳನ್ನು ಪರಿಶೀಲಿಸಲು, ಯಾವ ಜಾಹೀರಾತು ಪ್ರದರ್ಶಿಸಬೇಕೆಂದು ನಿರ್ಧರಿಸಲು ಮತ್ತು ನಿಮ್ಮ ಡ್ಯೂಟಿಯನ್ನು ದಾಖಲಿಸಲು ಇದನ್ನು ಬಳಸಲಾಗುತ್ತದೆ. ನೀವು ಡ್ಯೂಟಿ ಮುಗಿಸಿದಾಗ ಸಂಗ್ರಹಣೆ ನಿಲ್ಲುತ್ತದೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಈ ಒಪ್ಪಿಗೆಯನ್ನು ಹಿಂಪಡೆಯಬಹುದು; ಆಗ ನಿಮ್ಮ ಡ್ಯೂಟಿ ಮುಗಿಯುತ್ತದೆ ಮತ್ತು ಮತ್ತೆ ಒಪ್ಪಿಗೆ ನೀಡುವವರೆಗೆ ಡ್ಯೂಟಿ ಆರಂಭಿಸಲಾಗದು. ಸ್ಥಳ ದಾಖಲೆಗಳನ್ನು ಎಷ್ಟು ಕಾಲ ಇರಿಸಲಾಗುತ್ತದೆ ಎಂಬುದು ಇನ್ನೂ ನಿರ್ಧಾರವಾಗಿಲ್ಲ.',
      },
      te: {
        title: 'డ్యూటీలో ఉన్నప్పుడు లొకేషన్',
        body: 'మీరు డ్యూటీలో ఉన్నప్పుడు, OORO మీ ఫోన్ లొకేషన్‌ను సేకరిస్తుంది; కనిపించే నోటిఫికేషన్‌తో బ్యాక్‌గ్రౌండ్‌లో కూడా సేకరిస్తుంది. రైడ్‌లను ధృవీకరించడానికి, ఏ ప్రకటన ప్రదర్శించాలో నిర్ణయించడానికి మరియు మీ డ్యూటీని నమోదు చేయడానికి దీనిని ఉపయోగిస్తారు. మీరు డ్యూటీ ముగించినప్పుడు సేకరణ ఆగుతుంది. మీరు ఎప్పుడైనా ఈ సమ్మతిని ఉపసంహరించుకోవచ్చు; అప్పుడు మీ డ్యూటీ ముగుస్తుంది, మళ్లీ సమ్మతి ఇచ్చే వరకు డ్యూటీ ప్రారంభించలేరు. లొకేషన్ రికార్డులను ఎంత కాలం ఉంచుతారో ఇంకా నిర్ణయించలేదు.',
      },
      hi: {
        title: 'ड्यूटी के दौरान लोकेशन',
        body: 'जब आप ड्यूटी पर होते हैं, OORO आपके फ़ोन की लोकेशन एकत्र करता है, दिखाई देने वाली सूचना के साथ बैकग्राउंड में भी। इसका उपयोग राइड की पुष्टि करने, यह तय करने कि कौन सा विज्ञापन चले और आपकी ड्यूटी दर्ज करने के लिए होता है। ड्यूटी समाप्त करने पर यह संग्रह रुक जाता है। आप यह सहमति कभी भी वापस ले सकते हैं; ऐसा करने पर आपकी ड्यूटी समाप्त हो जाती है और दोबारा सहमति देने तक आप ड्यूटी शुरू नहीं कर सकते। लोकेशन रिकॉर्ड कितने समय तक रखे जाएँगे, यह अभी तय नहीं हुआ है।',
      },
    },
  },
  DATA_PROCESSING: {
    version: 1,
    status: 'DRAFT',
    text: {
      en: {
        title: 'Processing your data',
        body: 'OORO processes your name and contact details, identity and vehicle documents, payout account reference, ride activity, duty records and earnings to verify you, run your duty, calculate earnings, handle support and meet legal duties. You can withdraw this consent at any time; that ends your duty and stops new ride data being accepted. Records already made are not deleted by withdrawal. How long they are kept has not yet been decided.',
      },
      kn: {
        title: 'ನಿಮ್ಮ ಮಾಹಿತಿಯ ಸಂಸ್ಕರಣೆ',
        body: 'ನಿಮ್ಮನ್ನು ಪರಿಶೀಲಿಸಲು, ನಿಮ್ಮ ಡ್ಯೂಟಿ ನಡೆಸಲು, ಗಳಿಕೆ ಲೆಕ್ಕ ಹಾಕಲು, ಸಹಾಯ ನೀಡಲು ಮತ್ತು ಕಾನೂನು ಬಾಧ್ಯತೆಗಳನ್ನು ಪೂರೈಸಲು OORO ನಿಮ್ಮ ಹೆಸರು ಮತ್ತು ಸಂಪರ್ಕ ವಿವರಗಳು, ಗುರುತು ಮತ್ತು ವಾಹನ ದಾಖಲೆಗಳು, ಹಣ ಪಾವತಿ ಖಾತೆಯ ಉಲ್ಲೇಖ, ಸವಾರಿ ಚಟುವಟಿಕೆ, ಡ್ಯೂಟಿ ದಾಖಲೆಗಳು ಮತ್ತು ಗಳಿಕೆಯನ್ನು ಸಂಸ್ಕರಿಸುತ್ತದೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಈ ಒಪ್ಪಿಗೆಯನ್ನು ಹಿಂಪಡೆಯಬಹುದು; ಆಗ ನಿಮ್ಮ ಡ್ಯೂಟಿ ಮುಗಿಯುತ್ತದೆ ಮತ್ತು ಹೊಸ ಸವಾರಿ ಮಾಹಿತಿ ಸ್ವೀಕರಿಸುವುದಿಲ್ಲ. ಹಿಂಪಡೆಯುವುದರಿಂದ ಈಗಾಗಲೇ ಇರುವ ದಾಖಲೆಗಳು ಅಳಿಸಲ್ಪಡುವುದಿಲ್ಲ. ಅವುಗಳನ್ನು ಎಷ್ಟು ಕಾಲ ಇರಿಸಲಾಗುತ್ತದೆ ಎಂಬುದು ಇನ್ನೂ ನಿರ್ಧಾರವಾಗಿಲ್ಲ.',
      },
      te: {
        title: 'మీ సమాచార ప్రాసెసింగ్',
        body: 'మిమ్మల్ని ధృవీకరించడానికి, మీ డ్యూటీ నడపడానికి, సంపాదన లెక్కించడానికి, సహాయం అందించడానికి మరియు చట్టపరమైన బాధ్యతలు నెరవేర్చడానికి OORO మీ పేరు మరియు సంప్రదింపు వివరాలు, గుర్తింపు మరియు వాహన పత్రాలు, చెల్లింపు ఖాతా సూచన, రైడ్ కార్యకలాపం, డ్యూటీ రికార్డులు మరియు సంపాదనను ప్రాసెస్ చేస్తుంది. మీరు ఎప్పుడైనా ఈ సమ్మతిని ఉపసంహరించుకోవచ్చు; అప్పుడు మీ డ్యూటీ ముగుస్తుంది, కొత్త రైడ్ సమాచారం స్వీకరించబడదు. ఉపసంహరణ వల్ల ఇప్పటికే ఉన్న రికార్డులు తొలగించబడవు. వాటిని ఎంత కాలం ఉంచుతారో ఇంకా నిర్ణయించలేదు.',
      },
      hi: {
        title: 'आपके डेटा का उपयोग',
        body: 'आपकी पुष्टि करने, आपकी ड्यूटी चलाने, कमाई का हिसाब लगाने, सहायता देने और कानूनी दायित्व पूरे करने के लिए OORO आपका नाम और संपर्क विवरण, पहचान और वाहन दस्तावेज़, भुगतान खाते का संदर्भ, राइड गतिविधि, ड्यूटी रिकॉर्ड और कमाई का उपयोग करता है। आप यह सहमति कभी भी वापस ले सकते हैं; ऐसा करने पर आपकी ड्यूटी समाप्त हो जाती है और नया राइड डेटा स्वीकार नहीं किया जाता। सहमति वापस लेने से पहले से बने रिकॉर्ड नहीं हटते। वे कितने समय तक रखे जाएँगे, यह अभी तय नहीं हुआ है।',
      },
    },
  },
}

/** Screen labels, served with the wording so one language choice covers the whole consent screen. */
export const CONSENT_LABELS: Record<ConsentLocale, { heading: string; draft: string; agree: string; withdraw: string; granted: string; missing: string; withdrawn: string; outdated: string; unavailable: string; continue: string; history: string; withdrawEffect: string }> = {
  en: { heading: 'Your consent', draft: 'DRAFT wording. Not yet approved by legal review.', agree: 'I agree', withdraw: 'Withdraw consent', granted: 'Given', missing: 'Not given', withdrawn: 'Withdrawn', outdated: 'Wording changed. Please read and agree again.', unavailable: 'Consent cannot be collected yet. Duty is unavailable until the wording is approved.', continue: 'Continue', history: 'History', withdrawEffect: 'If you withdraw, location tracking stops now and your duty and screen shift end. You cannot start duty again until you give consent again. Consent can be given only when approved wording is available.' },
  kn: { heading: 'ನಿಮ್ಮ ಒಪ್ಪಿಗೆ', draft: 'ಕರಡು ಪಠ್ಯ. ಕಾನೂನು ಪರಿಶೀಲನೆಯ ಅನುಮೋದನೆ ಇನ್ನೂ ಆಗಿಲ್ಲ.', agree: 'ನಾನು ಒಪ್ಪುತ್ತೇನೆ', withdraw: 'ಒಪ್ಪಿಗೆ ಹಿಂಪಡೆಯಿರಿ', granted: 'ನೀಡಲಾಗಿದೆ', missing: 'ನೀಡಿಲ್ಲ', withdrawn: 'ಹಿಂಪಡೆಯಲಾಗಿದೆ', outdated: 'ಪಠ್ಯ ಬದಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಓದಿ ಮತ್ತೆ ಒಪ್ಪಿಗೆ ನೀಡಿ.', unavailable: 'ಇನ್ನೂ ಒಪ್ಪಿಗೆ ಪಡೆಯಲಾಗುವುದಿಲ್ಲ. ಪಠ್ಯ ಅನುಮೋದನೆಯಾಗುವವರೆಗೆ ಡ್ಯೂಟಿ ಲಭ್ಯವಿಲ್ಲ.', continue: 'ಮುಂದುವರಿಸಿ', history: 'ಇತಿಹಾಸ', withdrawEffect: 'ನೀವು ಹಿಂಪಡೆದರೆ, ಸ್ಥಳ ಟ್ರ್ಯಾಕಿಂಗ್ ಈಗಲೇ ನಿಲ್ಲುತ್ತದೆ ಮತ್ತು ನಿಮ್ಮ ಡ್ಯೂಟಿ ಹಾಗೂ ಸ್ಕ್ರೀನ್ ಶಿಫ್ಟ್ ಕೊನೆಗೊಳ್ಳುತ್ತವೆ. ಮತ್ತೆ ಒಪ್ಪಿಗೆ ನೀಡುವವರೆಗೆ ಡ್ಯೂಟಿ ಆರಂಭಿಸಲಾಗುವುದಿಲ್ಲ. ಅನುಮೋದಿತ ಪಠ್ಯ ಲಭ್ಯವಾದಾಗ ಮಾತ್ರ ಒಪ್ಪಿಗೆ ನೀಡಬಹುದು.' },
  te: { heading: 'మీ సమ్మతి', draft: 'ముసాయిదా పాఠ్యం. న్యాయ సమీక్ష ఆమోదం ఇంకా లేదు.', agree: 'నేను అంగీకరిస్తున్నాను', withdraw: 'సమ్మతి ఉపసంహరించండి', granted: 'ఇచ్చారు', missing: 'ఇవ్వలేదు', withdrawn: 'ఉపసంహరించారు', outdated: 'పాఠ్యం మారింది. దయచేసి చదివి మళ్లీ అంగీకరించండి.', unavailable: 'ఇప్పుడే సమ్మతి తీసుకోలేము. పాఠ్యం ఆమోదం పొందే వరకు డ్యూటీ అందుబాటులో లేదు.', continue: 'కొనసాగించు', history: 'చరిత్ర', withdrawEffect: 'మీరు ఉపసంహరిస్తే, లొకేషన్ ట్రాకింగ్ ఇప్పుడే ఆగుతుంది, మీ డ్యూటీ మరియు స్క్రీన్ షిఫ్ట్ ముగుస్తాయి. మళ్లీ సమ్మతి ఇచ్చే వరకు డ్యూటీ ప్రారంభించలేరు. ఆమోదించిన పాఠ్యం అందుబాటులో ఉన్నప్పుడే సమ్మతి ఇవ్వగలరు.' },
  hi: { heading: 'आपकी सहमति', draft: 'मसौदा पाठ। कानूनी समीक्षा से अभी स्वीकृत नहीं।', agree: 'मैं सहमत हूँ', withdraw: 'सहमति वापस लें', granted: 'दी गई', missing: 'नहीं दी गई', withdrawn: 'वापस ली गई', outdated: 'पाठ बदल गया है। कृपया पढ़कर दोबारा सहमति दें।', unavailable: 'अभी सहमति नहीं ली जा सकती। पाठ स्वीकृत होने तक ड्यूटी उपलब्ध नहीं है।', continue: 'आगे बढ़ें', history: 'इतिहास', withdrawEffect: 'सहमति वापस लेने पर लोकेशन ट्रैकिंग अभी रुक जाएगी और आपकी ड्यूटी तथा स्क्रीन शिफ्ट समाप्त हो जाएगी। दोबारा सहमति देने तक आप ड्यूटी शुरू नहीं कर सकते। सहमति तभी दी जा सकती है जब स्वीकृत पाठ उपलब्ध हो।' },
}
