type HistorySection = {
  /** Nó do modelo (`at0001`..): é por ele, e não pelo título, que o filtro S/O/A/P reconhece a seção. */
  nodeId: string;
  text: string;
  title: string;
};

/** Uma nota do histórico do paciente, como o carregador do prontuário a entrega. */
export type ClinicalHistoryItem = {
  author: {
    fullName: string;
  };
  encounteredAt: Date | string;
  id: string;
  kind: "narrative" | "soap";
  sections: HistorySection[];
  title: string;
};
