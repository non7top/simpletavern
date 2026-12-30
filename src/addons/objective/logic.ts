import type { ChatMsg } from '../../main/core/llm';
import type { Message } from '../../shared/types';

export const MAX_GOAL_CHARS = 2000;
export const MAX_TASK_CHARS = 300;
export const MAX_TASKS = 30;

export interface Task {
  id: number;
  text: string;
  done: boolean;
  // The reply that completed the task, as `replyKey` names it; absent when you ticked it yourself.
  by?: string;
}

// Changes when the reply is retried or swiped to another version, not when it is edited or continued.
export const replyKey = (message: Message): string => `${message.id}:${message.creationTime}:${Math.max(message.variants?.indexOf(null) ?? 0, 0)}`;

// A task the model ticked counts only while the reply that completed it is still in the chat.
export const isDone = (task: Task, replies: Set<string>): boolean => task.done && (task.by === undefined || replies.has(task.by));

export const planMessages = (goal: string, about: string, maxTasks: number): ChatMsg[] => [
  {
    role: 'system',
    content: `Split the goal of a roleplay into at most ${maxTasks} short tasks, in the order they should happen. Each task is one thing that can be seen to have happened in the story. Reply with only a numbered list.`,
  },
  { role: 'user', content: `${about ? `${about}\n\n` : ''}Goal: ${goal}` },
];

export function parseTasks(reply: string, maxTasks: number): string[] {
  const lines = reply.split('\n').map((line) => line.trim()).filter(Boolean);
  const listed = lines.filter((line) => /^(\d+[.)]|[-*])\s+/.test(line));
  return (listed.length ? listed : lines)
    .map((line) => line.replace(/^(\d+[.)]|[-*])\s+/, '').replace(/^\*\*(.*)\*\*$/, '$1').trim().slice(0, MAX_TASK_CHARS))
    .filter(Boolean)
    .slice(0, maxTasks);
}

export const checkMessages = (task: string, transcript: string): ChatMsg[] => [
  { role: 'system', content: 'You check the progress of a roleplay. Say whether the task has been completed in the messages. A task that was only mentioned, planned or started is not completed. Reply with only YES or NO.' },
  { role: 'user', content: `Messages, oldest first:\n\n${transcript}\n\nTask: ${task}` },
];

export const saysYes = (reply: string): boolean => /^\W*yes\b/i.test(reply);

export const objectiveText = (goal: string, task: string): string =>
  `Current objective: ${task}\nIt is one step towards this goal: ${goal}\nMove the story towards the objective naturally and in character, without mentioning it and without jumping ahead to later steps.`;
