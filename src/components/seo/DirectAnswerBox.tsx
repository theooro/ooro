export function DirectAnswerBox({ answer }: { answer: string }) {
  return <span data-direct-answer="true">{answer}</span>;
}
