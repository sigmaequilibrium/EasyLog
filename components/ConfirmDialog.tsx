import React from 'react';
import { AlertTriangle } from 'lucide-react';

/** Something that must not happen without an answer from the driver. */
export interface Question {
  title: string;
  lines: string[];
  choices: { label: string; onChoose: () => void; isDanger?: boolean }[];
  cancelLabel?: string;
}

interface ConfirmDialogProps {
  question: Question;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ question, onClose }) => (
  // z-[58]: above the settings (z-50) and the map (z-[55]), below the messages (z-[60])
  <div className="fixed inset-0 bg-black/60 z-[58] flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in">
    <div role="alertdialog" aria-modal="true" aria-label={question.title} className="bg-white rounded-2xl shadow-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
      <h3 className="text-lg font-bold text-gray-900 flex items-start">
        <AlertTriangle size={20} className="mr-2 mt-0.5 text-amber-600 shrink-0" />
        {question.title}
      </h3>
      <div className="space-y-2 text-sm text-gray-600 leading-relaxed">
        {question.lines.map(line => <p key={line}>{line}</p>)}
      </div>
      <div className="space-y-2 pt-1">
        {question.choices.map(choice => (
          <button
            key={choice.label}
            type="button"
            onClick={() => {
              onClose();
              choice.onChoose();
            }}
            className={`w-full py-3 px-3 text-white text-sm font-bold rounded-xl transition ${choice.isDanger ? 'bg-red-600 hover:bg-red-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}
          >
            {choice.label}
          </button>
        ))}
        <button
          type="button"
          onClick={onClose}
          className="w-full py-3 px-3 bg-white border border-gray-200 text-gray-700 text-sm font-semibold rounded-xl hover:bg-gray-50 transition"
        >
          {question.cancelLabel ?? 'Cancel'}
        </button>
      </div>
    </div>
  </div>
);
