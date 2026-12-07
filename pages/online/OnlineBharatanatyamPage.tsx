import React from 'react';
import OnlineClassLanding, { type OnlineLandingConfig } from '../../components/online/OnlineClassLanding';

const config: OnlineLandingConfig = {
  pageTitle: 'Online Bharatanatyam Classes for Kids & Adults | Live Classes Worldwide – Nadanaloga',
  metaDescription:
    'Live, interactive online Bharatanatyam classes for kids and adults, beginner to advanced, from Nadanaloga Fine Arts Academy, Chennai (since 2008). Book a free 30-minute online demo class.',
  eyebrow: 'Live online classes · Since 2008',
  headline: (
    <>
      Online <span className="bg-gradient-to-r from-yellow-300 via-orange-400 to-pink-400 bg-clip-text text-transparent">Bharatanatyam</span> Classes for Kids &amp; Adults
    </>
  ),
  intro:
    'Learn Bharatanatyam live with experienced teachers from our Chennai academy. Real-time, interactive classes in small groups or one-to-one, wherever you are in the world.',
  whatsappMessage: 'Hi Nadanaloga, I am interested in online Bharatanatyam classes. Please share the details and a free demo slot.',
  courses: ['bharatanatyam'],
  heroImage: '/danceImages/responsive/large/EGM_7361_DxO.webp',
  timezones: ['IST', 'ET', 'UK', 'UAE', 'SGT'],
  feesText:
    'Fees depend on the level and on group or one-to-one classes. We have India and international plans; overseas families are billed in their own currency and can pay online by card.',
  faqs: [
    { q: 'What age can my child start online Bharatanatyam?', a: 'Children usually start Bharatanatyam from 5 years of age. Adults are very welcome too; there is no upper age limit.' },
    { q: 'Do I need any prior dance experience?', a: 'No. We start complete beginners from the basics (posture, aramandi and the first adavus) and also teach intermediate and advanced students.' },
    { q: 'Can Bharatanatyam really be learnt online?', a: 'Yes. Classes are live and interactive, so the teacher watches every student on camera and corrects posture, hand gestures and footwork in real time.' },
    { q: 'What if we miss a class?', a: 'Let us know in advance where possible. The academy arranges make-up classes so your child does not fall behind.' },
    { q: 'We live outside India. How do timings work?', a: 'We teach students in many time zones. After the demo we fix a batch or one-to-one timing that suits your local time, including weekend options.' },
    { q: 'How do we pay the fees?', a: 'Fees are shared on enquiry. Families in India and abroad can pay online; overseas families are billed in their own currency and can pay by card.' },
    { q: 'Are classes recorded? Is there a recorded course?', a: 'No. All our classes are live with a teacher; we do not sell a recorded course. Live correction is what makes the learning work.' },
    { q: 'Are there grade exams or certificates?', a: 'Our Bharatanatyam syllabus is structured grade by grade with grade-wise certification. Ask us how grade exams work for online students.' },
  ],
  finalHeadline: 'Start your Bharatanatyam journey online',
};

const OnlineBharatanatyamPage: React.FC = () => <OnlineClassLanding config={config} />;

export default OnlineBharatanatyamPage;
