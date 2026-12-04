const ActionableFeedback = ({ feedback }: { feedback: Feedback }) => {
    if (!feedback.actionPlan?.length) return null;

    return (
        <section className="rounded-2xl bg-white p-6 shadow-md" aria-labelledby="actionable-feedback-title">
            <div className="mb-6">
                <h2 id="actionable-feedback-title" className="text-2xl font-bold !text-black">Your Improvement Plan</h2>
                <p className="mt-1 text-sm text-gray-600">Start with the highest-impact changes for this role.</p>
            </div>

            <ol className="flex flex-col gap-3">
                {feedback.actionPlan
                    .slice()
                    .sort((a, b) => a.priority - b.priority)
                    .map((item, index) => (
                        <li key={`${item.priority}-${item.title}`} className="flex gap-4 rounded-xl border border-gray-200 p-4">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700">
                                {index + 1}
                            </span>
                            <div>
                                <h3 className="font-semibold text-gray-900">{item.title}</h3>
                                <p className="mt-1 text-sm text-gray-600">{item.reason}</p>
                                <p className="mt-2 text-sm text-gray-800"><span className="font-semibold">Next step: </span>{item.action}</p>
                            </div>
                        </li>
                    ))}
            </ol>
        </section>
    );
};

export default ActionableFeedback;
