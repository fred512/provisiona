-- Regra de Transporte mais completa (gasolina, postos, Uber, 99, pedágio...).
-- A antiga casava "posto" dentro de "imposto". Só troca a regra padrão do seed;
-- regras que o usuário criou ou editou ficam como estão.
update public.regras_categoria
set padrao = '\buber|\b99 ?(ride|app|pop|taxi|tecnologia)\b|\bauto ?posto|\bposto\b|\bshell\b|ipiranga|petrobras|br mania|gasolina|etanol|combust[ií]vel|cabify|estacionamento|ped[aá]gio'
where padrao = 'uber|99 ?ride|posto|shell|ipiranga';
