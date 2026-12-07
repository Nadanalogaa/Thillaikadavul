import React from 'react';
import OnlineClassLanding, { type OnlineLandingConfig } from '../../components/online/OnlineClassLanding';

const config: OnlineLandingConfig = {
  pageTitle: 'Online Bharatanatyam & Carnatic Vocal Classes in India | Coimbatore, Madurai, Trichy & More – Nadanaloga',
  metaDescription:
    'Live online Bharatanatyam and Carnatic vocal classes for families across India and Tamil Nadu: Coimbatore, Madurai, Trichy, Salem, Erode, Tirunelveli, Thanjavur, Vellore and more. Free 30-minute demo.',
  eyebrow: 'Live online classes across India',
  headline: (
    <>
      Learn from a <span className="bg-gradient-to-r from-yellow-300 via-orange-400 to-pink-400 bg-clip-text text-transparent">Chennai academy</span>, from your home town
    </>
  ),
  intro:
    'Live online Bharatanatyam and Carnatic Vocal classes for families across Tamil Nadu and the rest of India. Same teachers and syllabus as our Chennai classrooms, without the travel.',
  whatsappMessage: 'Hi Nadanaloga, I am from outside Chennai and interested in online Bharatanatyam / Carnatic Vocal classes. Please share the details and a free demo slot.',
  courses: ['bharatanatyam', 'vocal'],
  heroImage: '/danceImages/responsive/large/EGM_7524_DxO.webp',
  whyExtra: [
    { title: 'No travel to Chennai', text: 'Get Chennai-academy teaching at home, wherever you are in Tamil Nadu or India.' },
  ],
  places: {
    title: 'Join live from anywhere in Tamil Nadu or India',
    items: ['Coimbatore', 'Madurai', 'Trichy', 'Salem', 'Erode', 'Tirunelveli', 'Thanjavur', 'Vellore', 'Other Tamil Nadu districts', 'Other Indian states'],
  },
  timezones: ['IST'],
  timingsNote: 'Sample slots, we fix timings with you. Morning, evening and weekend batches are available, as well as one-to-one classes.',
  feesText: 'Fees depend on the course, level and on group or one-to-one classes. Message us for the current India plans; fees can be paid online.',
  faqs: [
    { q: 'What age can children start?', a: 'Bharatanatyam usually starts from 5 years of age and Carnatic vocal from 7. Adults are welcome in both.' },
    { q: 'Do we need any prior experience?', a: 'No. We teach complete beginners from the basics as well as intermediate and advanced students.' },
    { q: 'Are the online classes the same as in Chennai?', a: 'Yes. Online students follow the same syllabus and learn from the same faculty as our Chennai classes, in live, interactive sessions.' },
    { q: 'What if we miss a class?', a: 'Let us know in advance where possible. The academy arranges make-up classes so you do not fall behind.' },
    { q: 'What timings are available?', a: 'Morning, evening and weekend batches. After the free demo we fix a batch or one-to-one timing that suits your family.' },
    { q: 'How do we pay the fees?', a: 'Fees are shared on enquiry and can be paid online.' },
    { q: 'Are classes recorded?', a: 'No. All our classes are live with a teacher; we do not sell a recorded course.' },
    { q: 'Are there grade exams or certificates?', a: 'Our Bharatanatyam syllabus is structured grade by grade with grade-wise certification. Ask us how grade exams work for online students.' },
  ],
  finalHeadline: 'Bring Chennai-quality classical arts training home',
};

const OnlineClassesIndiaPage: React.FC = () => <OnlineClassLanding config={config} />;

export default OnlineClassesIndiaPage;
