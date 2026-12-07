import React from 'react';
import OnlineClassLanding, { type OnlineLandingConfig } from '../../components/online/OnlineClassLanding';

const config: OnlineLandingConfig = {
  pageTitle: 'Online Carnatic Vocal Classes for Kids & Adults | Live Carnatic Music Lessons – Nadanaloga',
  metaDescription:
    'Learn Carnatic vocal music online in live, interactive classes: voice culture, shruti, varisais, ragas, varnams and kritis. Beginner to advanced, kids and adults. Free 30-minute online demo.',
  eyebrow: 'Live online classes · Since 2008',
  headline: (
    <>
      Online <span className="bg-gradient-to-r from-yellow-300 via-orange-400 to-pink-400 bg-clip-text text-transparent">Carnatic Vocal</span> Classes
    </>
  ),
  intro:
    'Learn Carnatic music live with experienced vocal teachers from our Chennai academy. Interactive classes in small groups or one-to-one, for children and adults worldwide.',
  whatsappMessage: 'Hi Nadanaloga, I am interested in online Carnatic Vocal classes. Please share the details and a free demo slot.',
  courses: ['vocal'],
  heroImage: '/danceImages/responsive/large/PRAP3795_DxO.webp',
  timezones: ['IST', 'ET', 'UK', 'UAE', 'SGT'],
  feesText:
    'Fees depend on the level and on group or one-to-one classes. We have India and international plans; overseas families are billed in their own currency and can pay online by card.',
  faqs: [
    { q: 'What age can my child start Carnatic vocal?', a: 'Vocal classes are usually for children aged 7 and above, and for adults of any age.' },
    { q: 'I have never learnt music. Can I join?', a: 'Yes. We start beginners with voice culture, shruti and sarali varisai, and also teach intermediate and advanced students.' },
    { q: 'Does singing work over a video call?', a: 'Yes. Classes are live and interactive: the teacher sings, you sing back, and you get corrections on pitch, swaras and talam in real time.' },
    { q: 'What if I miss a class?', a: 'Let us know in advance where possible. The academy arranges make-up classes so you do not fall behind.' },
    { q: 'I live outside India. How are timings fixed?', a: 'We teach students in many time zones. After the demo we fix a batch or one-to-one timing that suits your local time, including weekends.' },
    { q: 'How do I pay?', a: 'Fees are shared on enquiry. You can pay online; overseas families are billed in their own currency and can pay by card.' },
    { q: 'Do you have recorded lessons?', a: 'No. All our classes are live with a teacher; we do not sell a recorded course.' },
  ],
  finalHeadline: 'Start learning Carnatic music online',
};

const OnlineCarnaticVocalPage: React.FC = () => <OnlineClassLanding config={config} />;

export default OnlineCarnaticVocalPage;
