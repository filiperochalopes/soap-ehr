const ptBR = {
  appShell: {
    footerDevelopedBy: "Desenvolvido por",
    footerDocs: "Docs",
    footerGithub: "Github",
    hidePersonalData: "Ocultar dados pessoais do paciente",
    logout: "Sair",
    navAgenda: "Agenda",
    navPatients: "Pacientes",
    settings: "Configurações",
    showPersonalData: "Exibir dados pessoais do paciente",
    tagline: "Prontuário inspirado em openEHR com interoperabilidade FHIR",
    userLine: "{{name}} · CRM {{crm}}/{{crmUf}}",
  },
  clinicalHistory: {
    empty: "Nenhum registro clínico anterior para este paciente.",
    kindNarrative: "Narrativa",
    kindSoap: "SOAP",
    title: "Registros anteriores ({{count}})",
  },
  clinicalSummary: {
    badge_one: "{{count}} registro SOAP",
    badge_other: "{{count}} registros SOAP",
    description:
      "Construído a partir de todos os registros SOAP anteriores, priorizando problemas e condições derivados da avaliação.",
    empty: "Ainda não há registros SOAP anteriores para gerar o resumo.",
    label: "Resumo com IA",
    loading: "Carregando resumo IPS com IA...",
    title: "Visão clínica no estilo IPS",
  },
  login: {
    accessToken: "Token de acesso",
    hideToken: "Ocultar token",
    personalAccess: "Acesso pessoal e seguro",
    showToken: "Mostrar token",
    submit: "Entrar",
    subtitle: "Digite seu token de acesso.",
    title: "Acessar prontuário",
    tokenNotRecognized: "Token não reconhecido ou inativo.",
    tokenRequired: "Informe o token de acesso.",
  },
};

export default ptBR;
