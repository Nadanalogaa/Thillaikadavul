import React from 'react';
import OnlineClassLanding, { type OnlineLandingConfig } from '../../components/online/OnlineClassLanding';

const config: OnlineLandingConfig = {
  pageTitle: 'Online Bharatanatyam & Carnatic Classes for NRI Kids | USA, UK, Canada, Australia, UAE – Nadanaloga',
  metaDescription:
    'Live online Bharatanatyam and Carnatic vocal classes for NRI families in the USA, UK, Canada, Australia, UAE, Singapore, Malaysia and Germany. Timings in your time zone, billing in your currency. Free demo.',
  eyebrow: 'Live online classes for NRI families',
  headline: (
    <>
      Keep Your Culture Alive, <span className="bg-gradient-to-r from-yellow-300 via-orange-400 to-pink-400 bg-clip-text text-transparent">Wherever You Live</span>
    </>
  ),
  intro:
    'Live Bharatanatyam and Carnatic Vocal classes for Indian families abroad, taught by teachers from our Chennai academy. Timings that fit your time zone, fees in your own currency.',
  whatsappMessage: 'Hi Nadanaloga, we live abroad and are interested in online Bharatanatyam / Carnatic Vocal classes for our family. Please share the details and a free demo slot.',
  courses: ['bharatanatyam', 'vocal'],
  heroImage: '/danceImages/responsive/large/EGM_7745_DxO.webp',
  whyExtra: [
    { title: 'Your time zone, your currency', text: 'Class times are fixed around your local time, and overseas families are billed in their own currency and pay online by card.' },
  ],
  places: {
    title: 'Join live from',
    items: ['USA', 'UK', 'Canada', 'Australia', 'UAE', 'Singapore', 'Malaysia', 'Germany', 'and anywhere else'],
  },
  timezones: ['IST', 'ET', 'UK', 'UAE', 'SGT'],
  feesText:
    'We have international plans for group and one-to-one classes. Overseas families are billed in their own currency and can pay online by card.',
  faqs: [
    { q: 'What age can our child start?', a: 'Bharatanatyam usually starts from 5 years of age and Carnatic vocal from 7. Parents and other adults are welcome to learn too.' },
    { q: 'Our child has never learnt dance or music. Is that okay?', a: 'Yes. We start beginners from the basics and also teach intermediate and advanced students.' },
    { q: 'How do you handle time zones?', a: 'We teach families in many countries. After the free demo we fix a batch or one-to-one timing that suits your local time, including weekends. The table above shows sample slots.' },
    { q: 'What if we miss a class?', a: 'Let us know in advance where possible. The academy arranges make-up classes so your child does not fall behind.' },
    { q: 'How do we pay from abroad?', a: 'Overseas families are billed in their own currency and can pay online by card. Fees are shared on enquiry.' },
    { q: 'Are classes recorded?', a: 'No. All our classes are live with a teacher; we do not sell a recorded course. Live correction is what makes the learning work.' },
    { q: 'Are there grade exams or certificates?', a: 'Our Bharatanatyam syllabus is structured grade by grade with grade-wise certification. Ask us how grade exams work for online students.' },
  ],
  finalHeadline: 'Give your child the gift of Indian classical arts',
};

const OnlineClassesNRIPage: React.FC = () => <OnlineClassLanding config={config} />;

export default OnlineClassesNRIPage;
