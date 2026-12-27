import type { Block } from "@blocknote/core";

export type NotFoundResult = {
  ok: false;
  code: "not_found";
  error: string;
};

export type SceneListItem = {
  id: string;
  name: string;
  fragmentCount: number;
  updatedAt: string;
};

export type FragmentData = {
  id: string;
  title: string;
  content: Block[];
  createdAt: string;
};

export type SceneDetail = {
  id: string;
  name: string;
  fragments: FragmentData[];
};
