/** Plain, quotable answer placed directly under the H1. Keep it 40-60 words. */
export function DirectAnswerBox({ answer }: { answer: string }) {
  return <p data-direct-answer className="mt-6 max-w-[68ch] rounded-xl border border-white/20 bg-white/5 p-5 text-base leading-7 text-neutral-100 sm:text-lg sm:leading-8">{answer}</p>;
}
