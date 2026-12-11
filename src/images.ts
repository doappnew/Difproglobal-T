// Visuels fournis par le promoteur. Une catégorie ou un service sans image garde le fond uni (aucune image sans rapport n'est ajoutée).
const I = (n: string) => `/img/${n}.jpg`;
export const heroSlides = [I('reunion'), I('strategie'), I('immobilier'), I('cubes'), I('communication'), I('formation')];
export const catImage: Record<string, string> = {
  pro: I('reunion'), num: I('site-web'), form: I('formation'), ent: I('cubes'),
  com: I('commerce'), immo: I('immobilier'), crea: I('communication'),
};
export const serviceImage: Record<string, string> = {
  conseil: I('reunion'), projets: I('etapes-projet'), web: I('site-web'), app: I('site-web'),
  entre: I('cubes'), numform: I('formation'), partenaires: I('strategie'),
  catalogue: I('commerce'), vendeurs: I('commerce'), immo: I('immobilier'), reno: I('immobilier'), digital: I('communication'),
};
export const imageFor = (serviceId: string, cat: string): string | undefined => serviceImage[serviceId] || catImage[cat];
