/** A wolf at night: grey for one, black for the other. It must look the same whoever it stands for, and the page may not hold the word itself. */
export const NightFace = ({ voice }: { voice: 1 | 2 | null }) => (
  <svg className="night-face" data-voice={voice ?? undefined} viewBox="0 0 48 48" aria-hidden="true">
    <circle className="backdrop" cx="24" cy="24" r="24" />
    <path className="fur" d="M9 7c5 1 8.500 3.500 10.500 7a18 18 0 0 1 9 0C30.500 10.500 34 8 39 7c1 6 .5 11-1.500 15l3.500 7-5.500 1.500C33 37 29 41.500 24 43c-5-1.500-9-6-11.500-12.500L7 29l3.500-7C8.500 18 8 13 9 7Z" />
    <path className="ear" d="M12 11.500c2.500 1 4 2.500 5 4.500l-4 3.500c-1-2.500-1.300-5-1-8Zm24 0c.3 3 0 5.500-1 8L31 16c1-2 2.500-3.500 5-4.500Z" />
    <path className="muzzle" d="M24 24c2.500 2.500 6.500 4 10 3.500C32 33.500 28.500 38.500 24 40c-4.500-1.500-8-6.500-10-12.500 3.500.5 7.500-1 10-3.500Z" />
    <path className="eye" d="m14.500 22 6 2.300c-1.800 1.600-4.600 1.100-6-2.300Zm19 0-6 2.300c1.800 1.600 4.600 1.100 6-2.300Z" />
    <path className="nose" d="M21 32.500h6c0 2-1.500 3.200-3 3.700-1.500-.5-3-1.700-3-3.700Z" />
  </svg>
)
