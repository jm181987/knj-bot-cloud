// Límite único del prompt (maestro y de cada bot): interfaz, servidor y API
// comparten esta constante para no desincronizarse.
export const PROMPT_MAX_LENGTH=20000;
// Prompt del bot ya compuesto con la identidad y las áreas que agrega el
// sistema (tenantPrompt): el texto del usuario sigue limitado a
// PROMPT_MAX_LENGTH y el margen cubre ese sufijo sin truncarlo.
export const TENANT_PROMPT_MAX_LENGTH=PROMPT_MAX_LENGTH+4000;
