// Catálogo fechado das consultas ao RM: o único lugar com SQL do RM. Quem consulta passa o nome da consulta, nunca o texto,
// e os valores vão sempre como parâmetros com tipo. test/rm-query-catalog.test.ts confere que todas só leem, e só das
// tabelas de RM_TABLES. Tabela nova entra na lista e na conferência de acesso (accessCheck).

export const RM_TABLES = [
  'PFUFERIAS',
  'PFUFERIASPER',
  'PFFINANC',
  'PFMOVTEMP',
  'PPARAM',
  'PEVENTO',
  'PFUNC',
  'PFPERFF',
  'GBANCO',
  'PPESSOA',
  'PFUNCAO',
  'PSECAO',
  'GCOLIGADA',
] as const;

/** Permissões que o usuário do RM não pode ter. Vão como parâmetros da conferência de acesso, na ordem */
export const WRITE_PERMISSIONS = ['INSERT', 'UPDATE', 'DELETE', 'ALTER', 'CONTROL'] as const;

/** Linhas da conferência: os 4 papéis e cada permissão no banco e em cada tabela */
export const ACCESS_CHECK_ROWS = 4 + WRITE_PERMISSIONS.length * (RM_TABLES.length + 1);

/** int: Int; varchar16: VarChar(16); date: Date, com o valor em YYYY-MM-DD */
export type ParameterType = 'int' | 'varchar16' | 'date';

export interface CatalogQuery {
  text: string;
  parameters: Readonly<Record<string, ParameterType>>;
}

// Uma linha por papel ou permissão. RESULT: 1 tem, 0 não tem, NULL não deu para saber
const ACCESS_CHECK = `SELECT DB_NAME() AS DATABASE_NAME, R.CHECK_KIND, R.RESULT
FROM (
    SELECT 'role' AS CHECK_KIND, IS_SRVROLEMEMBER('sysadmin') AS RESULT
    UNION ALL
    SELECT 'role', IS_ROLEMEMBER(N.ROLE_NAME)
    FROM (VALUES ('db_owner'), ('db_datawriter'), ('db_ddladmin')) N (ROLE_NAME)
    UNION ALL
    SELECT 'permission', HAS_PERMS_BY_NAME(S.SECURABLE, S.SECURABLE_CLASS, P.PERMISSION_NAME)
    FROM (VALUES (QUOTENAME(DB_NAME()), 'DATABASE'),
                 ('dbo.PFUFERIAS', 'OBJECT'), ('dbo.PFUFERIASPER', 'OBJECT'), ('dbo.PFFINANC', 'OBJECT'),
                 ('dbo.PFMOVTEMP', 'OBJECT'), ('dbo.PPARAM', 'OBJECT'), ('dbo.PEVENTO', 'OBJECT'),
                 ('dbo.PFUNC', 'OBJECT'), ('dbo.PFPERFF', 'OBJECT'), ('dbo.GBANCO', 'OBJECT'),
                 ('dbo.PPESSOA', 'OBJECT'), ('dbo.PFUNCAO', 'OBJECT'), ('dbo.PSECAO', 'OBJECT'),
                 ('dbo.GCOLIGADA', 'OBJECT')) S(SECURABLE, SECURABLE_CLASS)
    CROSS JOIN (VALUES (@permission1), (@permission2), (@permission3), (@permission4), (@permission5)) P (PERMISSION_NAME)
) R`;

// Conferida com a tela do RM: não alterar sem repetir a conferência
const VACATION_PERIODS = `SELECT Z.INICIO_PERIODO, Z.FIM_PERIODO, Z.PERIODO_COMPLETO, Z.DATA_REFERENCIA, Z.SITUACAO_CALCULO,
       CASE WHEN Z.SITUACAO_CALCULO = 'OK' THEN Z.ACUMULADOS END AS DIAS_ACUMULADOS,
       CASE WHEN Z.SITUACAO_CALCULO = 'OK' THEN Z.ACUMULADOS - Z.USADOS END AS SALDO,
       CASE WHEN Z.SITUACAO_CALCULO <> 'OK' THEN NULL
            WHEN Z.ACUMULADOS - Z.USADOS - Z.MARCADOS > 0 THEN Z.ACUMULADOS - Z.USADOS - Z.MARCADOS
            ELSE 0 END AS DIAS_A_MARCAR,
       Z.USADOS AS DIAS_USADOS, Z.MARCADOS AS DIAS_MARCADOS, Z.PEDIDOS AS DIAS_PEDIDOS
FROM (
    SELECT Y.*,
           CASE WHEN Y.PERIODO_COMPLETO = 1 THEN Y.DIREITO ELSE Y.AVOS * Y.DIREITO / 12.0 END AS ACUMULADOS,
           CASE WHEN Y.DATA_REFERENCIA < EOMONTH(DATEADD(MONTH, -1, GETDATE())) THEN 'COMPETENCIA_ATRASADA'
                WHEN Y.FIM_PERIODO <> DATEADD(DAY, -1, DATEADD(YEAR, 1, Y.INICIO_PERIODO)) THEN 'PERIODO_FORA_DO_PADRAO'
                WHEN Y.QTD_NAO_TESTADA > 0 THEN 'SITUACAO_NAO_TESTADA'
                WHEN Y.FALTAS > 32 THEN 'FALTAS_A_CONFERIR'
                WHEN Y.FALTAS_GRAVADAS IS NULL AND Y.FALTAS_NO_MOVIMENTO > Y.FALTAS THEN 'FALTAS_A_CONFERIR'
                WHEN Y.FALTAS_GRAVADAS IS NULL AND Y.CODCOLIGADA = 1 AND Y.FALTAS > 0 THEN 'FALTAS_A_CONFERIR'
                ELSE 'OK' END AS SITUACAO_CALCULO
    FROM (
        SELECT X.*,
               X.MESES + CASE WHEN DATEDIFF(DAY, DATEADD(MONTH, X.MESES, X.INICIO_PERIODO), X.DATA_REFERENCIA) >= 14 THEN 1 ELSE 0 END AS AVOS,
               CASE WHEN X.FALTAS <= 5 THEN 30.0 WHEN X.FALTAS <= 14 THEN 24.0
                    WHEN X.FALTAS <= 23 THEN 18.0 WHEN X.FALTAS <= 32 THEN 12.0 ELSE 0.0 END AS DIREITO
        FROM (
            SELECT F.CODCOLIGADA,
                   CAST(F.INICIOPERAQUIS AS DATE) AS INICIO_PERIODO, CAST(F.FIMPERAQUIS AS DATE) AS FIM_PERIODO,
                   C.FIMCOMP AS DATA_REFERENCIA,
                   CASE WHEN F.FIMPERAQUIS <= C.FIMCOMP THEN 1 ELSE 0 END AS PERIODO_COMPLETO,
                   DATEDIFF(MONTH, F.INICIOPERAQUIS, C.FIMCOMP)
                     - CASE WHEN DATEADD(MONTH, DATEDIFF(MONTH, F.INICIOPERAQUIS, C.FIMCOMP), F.INICIOPERAQUIS) > C.FIMCOMP THEN 1 ELSE 0 END AS MESES,
                   CASE WHEN F.FIMPERAQUIS <= C.FIMCOMP THEN F.FALTAS END AS FALTAS_GRAVADAS,
                   COALESCE(CASE WHEN F.FIMPERAQUIS <= C.FIMCOMP THEN F.FALTAS END, A.FALTAS, 0) AS FALTAS,
                   COALESCE(V.FALTAS, 0) AS FALTAS_NO_MOVIMENTO,
                   COALESCE(G.USADOS, 0) AS USADOS, COALESCE(G.MARCADOS, 0) AS MARCADOS,
                   COALESCE(G.PEDIDOS, 0) AS PEDIDOS, COALESCE(G.QTD_NAO_TESTADA, 0) AS QTD_NAO_TESTADA
            FROM dbo.PFUFERIAS F
            INNER JOIN (SELECT CODCOLIGADA, EOMONTH(DATEFROMPARTS(ANOCOMP, MESCOMP, 1)) AS FIMCOMP
                        FROM dbo.PPARAM) C ON C.CODCOLIGADA = F.CODCOLIGADA
            OUTER APPLY (SELECT MIN(S.INICIOPERAQUIS) AS INICIO
                         FROM dbo.PFUFERIAS S
                         WHERE S.CODCOLIGADA = F.CODCOLIGADA AND S.CHAPA = F.CHAPA AND S.PERIODOABERTO = 1) O
            OUTER APPLY (SELECT SUM(M.REF) AS FALTAS
                         FROM dbo.PFFINANC M
                         WHERE M.CODCOLIGADA = F.CODCOLIGADA AND M.CHAPA = F.CHAPA AND M.CODEVENTO = '0008'
                           AND M.ANOCOMP * 12 + M.MESCOMP > YEAR(F.INICIOPERAQUIS) * 12 + MONTH(F.INICIOPERAQUIS)
                           AND M.ANOCOMP * 12 + M.MESCOMP <= YEAR(F.FIMPERAQUIS) * 12 + MONTH(F.FIMPERAQUIS)) A
            OUTER APPLY (SELECT SUM(T.REF) AS FALTAS
                         FROM dbo.PFMOVTEMP T
                         WHERE T.CODCOLIGADA = F.CODCOLIGADA AND T.CHAPA = F.CHAPA AND T.CODEVENTO = '0008'
                           AND T.ANOCOMP * 12 + T.MESCOMP > YEAR(F.INICIOPERAQUIS) * 12 + MONTH(F.INICIOPERAQUIS)
                           AND T.ANOCOMP * 12 + T.MESCOMP <= YEAR(F.FIMPERAQUIS) * 12 + MONTH(F.FIMPERAQUIS)) V
            OUTER APPLY (SELECT SUM(CASE WHEN P.SITUACAOFERIAS IN ('F', 'P') THEN COALESCE(P.NRODIASFERIAS, 0) + COALESCE(P.NRODIASABONO, 0) ELSE 0 END) AS USADOS,
                                SUM(CASE WHEN P.SITUACAOFERIAS = 'M' THEN COALESCE(P.NRODIASFERIAS, 0) + COALESCE(P.NRODIASABONO, 0) ELSE 0 END) AS MARCADOS,
                                SUM(CASE WHEN P.SITUACAOFERIAS = 'D' THEN COALESCE(P.NRODIASFERIAS, 0) + COALESCE(P.NRODIASABONO, 0) ELSE 0 END) AS PEDIDOS,
                                SUM(CASE WHEN P.SITUACAOFERIAS IN ('F', 'P', 'M', 'D') THEN 0 ELSE 1 END) AS QTD_NAO_TESTADA
                         FROM dbo.PFUFERIASPER P
                         WHERE P.CODCOLIGADA = F.CODCOLIGADA AND P.CHAPA = F.CHAPA AND P.FIMPERAQUIS = F.FIMPERAQUIS) G
            WHERE F.CODCOLIGADA = @companyCode
              AND F.CHAPA = @employeeNumber
              AND COALESCE(F.PERIODOPERDIDO, 0) = 0
              AND F.INICIOPERAQUIS <= C.FIMCOMP
              AND (F.PERIODOABERTO = 1 OR F.INICIOPERAQUIS > O.INICIO OR F.FIMPERAQUIS > C.FIMCOMP)
        ) X
    ) Y
) Z
ORDER BY Z.INICIO_PERIODO`;

// Última folha paga (NROPERIODO 2), só com os eventos de benefícios. Entregue pronta: não alterar sem repetir a conferência
const BENEFITS = `SELECT M.CODEVENTO, E.DESCRICAO, E.PROVDESCBASE, M.ANOCOMP, M.MESCOMP,
       CAST(MAX(M.DTPAGTO) AS DATE) AS DATA_PAGAMENTO,
       SUM(COALESCE(M.VALOR, 0)) AS VALOR
FROM dbo.PFFINANC M
INNER JOIN (
    SELECT U.CODCOLIGADA, U.CHAPA, MAX(U.ANOCOMP * 12 + U.MESCOMP) AS COMPETENCIA
    FROM dbo.PFFINANC U
    WHERE U.CODCOLIGADA = @companyCode AND U.CHAPA = @employeeNumber
      AND U.NROPERIODO = 2 AND U.DTPAGTO <= GETDATE()
    GROUP BY U.CODCOLIGADA, U.CHAPA
) C ON C.CODCOLIGADA = M.CODCOLIGADA AND C.CHAPA = M.CHAPA
   AND C.COMPETENCIA = M.ANOCOMP * 12 + M.MESCOMP
INNER JOIN dbo.PEVENTO E ON E.CODCOLIGADA = M.CODCOLIGADA AND E.CODIGO = M.CODEVENTO
WHERE M.NROPERIODO = 2
  AND M.CODEVENTO IN ('0277', '0329', '0006', '0032', '0257', '0386', '0399', '0441', '0442')
GROUP BY M.CODEVENTO, E.DESCRICAO, E.PROVDESCBASE, M.ANOCOMP, M.MESCOMP
ORDER BY M.CODEVENTO`;

// Cadastro e última folha paga (NROPERIODO 2). Vem uma linha mesmo sem folha. Entregue pronta: não alterar sem repetir a
// conferência. A PFUNC tem outros dados pessoais: nenhuma coluna a mais sem pedido
const PAYMENT = `SELECT CAST(F.DATAADMISSAO AS DATE) AS DATA_ADMISSAO, F.SALARIO, F.CODTIPO, F.CODRECEBIMENTO,
       B.NOME AS BANCO, D.ANOCOMP, D.MESCOMP, D.DATA_PAGAMENTO,
       S.PROVENTOS, S.DESCONTOS, R.LIQUIDO, R.INSS, R.IRRF, R.BASEFGTS
FROM dbo.PFUNC F
LEFT JOIN dbo.GBANCO B ON B.NUMBANCO = F.CODBANCOPAGTO
OUTER APPLY (
    SELECT TOP 1 M.ANOCOMP, M.MESCOMP, M.NROPERIODO, CAST(M.DTPAGTO AS DATE) AS DATA_PAGAMENTO
    FROM dbo.PFFINANC M
    WHERE M.CODCOLIGADA = F.CODCOLIGADA AND M.CHAPA = F.CHAPA
      AND M.NROPERIODO = 2 AND M.DTPAGTO <= GETDATE()
    ORDER BY M.ANOCOMP DESC, M.MESCOMP DESC
) D
OUTER APPLY (
    SELECT SUM(CASE WHEN E.PROVDESCBASE = 'P' THEN COALESCE(M.VALOR, 0) ELSE 0 END) AS PROVENTOS,
           SUM(CASE WHEN E.PROVDESCBASE = 'D' THEN COALESCE(M.VALOR, 0) ELSE 0 END) AS DESCONTOS
    FROM dbo.PFFINANC M
    INNER JOIN dbo.PEVENTO E ON E.CODCOLIGADA = M.CODCOLIGADA AND E.CODIGO = M.CODEVENTO
    WHERE M.CODCOLIGADA = F.CODCOLIGADA AND M.CHAPA = F.CHAPA
      AND M.ANOCOMP = D.ANOCOMP AND M.MESCOMP = D.MESCOMP AND M.NROPERIODO = D.NROPERIODO
) S
LEFT JOIN dbo.PFPERFF R ON R.CODCOLIGADA = F.CODCOLIGADA AND R.CHAPA = F.CHAPA
     AND R.ANOCOMP = D.ANOCOMP AND R.MESCOMP = D.MESCOMP AND R.NROPERIODO = D.NROPERIODO
WHERE F.CODCOLIGADA = @companyCode AND F.CHAPA = @employeeNumber`;

// 13º (NROPERIODO 3) pago neste ano e no anterior, uma linha por folha. Entregue pronta: não alterar sem repetir a conferência
const THIRTEENTH_SALARY = `SELECT M.ANOCOMP, M.MESCOMP, CAST(MAX(M.DTPAGTO) AS DATE) AS DATA_PAGAMENTO,
       MAX(CASE WHEN M.CODEVENTO = '0009' THEN 1 ELSE 0 END) AS TEM_PRIMEIRA,
       MAX(CASE WHEN M.CODEVENTO IN ('0139', '0358') THEN 1 ELSE 0 END) AS TEM_SEGUNDA,
       SUM(CASE WHEN E.PROVDESCBASE = 'P' THEN COALESCE(M.VALOR, 0) ELSE 0 END) AS PROVENTOS,
       SUM(CASE WHEN E.PROVDESCBASE = 'D' THEN COALESCE(M.VALOR, 0) ELSE 0 END) AS DESCONTOS,
       MAX(R.LIQUIDO) AS LIQUIDO
FROM dbo.PFFINANC M
INNER JOIN dbo.PEVENTO E ON E.CODCOLIGADA = M.CODCOLIGADA AND E.CODIGO = M.CODEVENTO
LEFT JOIN dbo.PFPERFF R ON R.CODCOLIGADA = M.CODCOLIGADA AND R.CHAPA = M.CHAPA
     AND R.ANOCOMP = M.ANOCOMP AND R.MESCOMP = M.MESCOMP AND R.NROPERIODO = M.NROPERIODO
WHERE M.CODCOLIGADA = @companyCode AND M.CHAPA = @employeeNumber
  AND M.NROPERIODO = 3 AND M.MESCOMP IN (11, 12)
  AND M.ANOCOMP >= YEAR(GETDATE()) - 1 AND M.DTPAGTO <= GETDATE()
GROUP BY M.ANOCOMP, M.MESCOMP
ORDER BY M.ANOCOMP, M.MESCOMP`;

// Identificação: vínculos ativos com o celular. Desligados e transferidos ficam de fora, menos o prestador avulso (U com
// tipo O). Entregue pronta: não alterar sem repetir a conferência
const REGISTRATION = `SELECT COUNT(*) AS QTD_VINCULOS
FROM dbo.PFUNC F
INNER JOIN dbo.PPESSOA P ON P.CODIGO = F.CODPESSOA
INNER JOIN dbo.PPARAM A ON A.CODCOLIGADA = F.CODCOLIGADA
WHERE (F.CODSITUACAO NOT IN ('D', 'U') OR (F.CODSITUACAO = 'U' AND F.CODTIPO = 'O'))
  AND A.ANOCOMP * 12 + A.MESCOMP >= (SELECT MAX(M.ANOCOMP * 12 + M.MESCOMP) - 1 FROM dbo.PPARAM M)
  AND EXISTS (
      SELECT 1
      FROM (
          SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(V.TELEFONE, ''), '(', ''), ')', ''), '-', ''), ' ', ''), '.', ''), '+', '') AS NUMERO
          FROM (SELECT P.TELEFONE1 AS TELEFONE UNION ALL SELECT P.TELEFONE2 UNION ALL SELECT P.TELEFONE3) V
      ) N
      WHERE LEN(N.NUMERO) = 11 AND SUBSTRING(N.NUMERO, 3, 1) = '9'
        AND LEFT(N.NUMERO, 2) = @areaCode AND RIGHT(N.NUMERO, 8) = @lastDigits
  )`;

// Identificação: os mesmos vínculos, com o nascimento e os dígitos do CPF conferidos no banco, que nunca saem dele.
// Entregue pronta: não alterar sem repetir a conferência. Nenhuma coluna a mais sem pedido
const EMPLOYMENT_LINKS = `SELECT F.CODCOLIGADA, F.CHAPA, F.CODPESSOA, F.NOME, F.CODTIPO,
       C.NOME AS CARGO, S.DESCRICAO AS SECAO, G.NOMEFANTASIA AS COLIGADA
FROM dbo.PFUNC F
INNER JOIN dbo.PPESSOA P ON P.CODIGO = F.CODPESSOA
INNER JOIN dbo.PPARAM A ON A.CODCOLIGADA = F.CODCOLIGADA
LEFT JOIN dbo.PFUNCAO C ON C.CODCOLIGADA = F.CODCOLIGADA AND C.CODIGO = F.CODFUNCAO
LEFT JOIN dbo.PSECAO S ON S.CODCOLIGADA = F.CODCOLIGADA AND S.CODIGO = F.CODSECAO
LEFT JOIN dbo.GCOLIGADA G ON G.CODCOLIGADA = F.CODCOLIGADA
WHERE (F.CODSITUACAO NOT IN ('D', 'U') OR (F.CODSITUACAO = 'U' AND F.CODTIPO = 'O'))
  AND A.ANOCOMP * 12 + A.MESCOMP >= (SELECT MAX(M.ANOCOMP * 12 + M.MESCOMP) - 1 FROM dbo.PPARAM M)
  AND CAST(P.DTNASCIMENTO AS DATE) = @birthDate
  AND LEFT(REPLACE(REPLACE(REPLACE(P.CPF, '.', ''), '-', ''), ' ', ''), 3) = @cpfPrefix
  AND EXISTS (
      SELECT 1
      FROM (
          SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(V.TELEFONE, ''), '(', ''), ')', ''), '-', ''), ' ', ''), '.', ''), '+', '') AS NUMERO
          FROM (SELECT P.TELEFONE1 AS TELEFONE UNION ALL SELECT P.TELEFONE2 UNION ALL SELECT P.TELEFONE3) V
      ) N
      WHERE LEN(N.NUMERO) = 11 AND SUBSTRING(N.NUMERO, 3, 1) = '9'
        AND LEFT(N.NUMERO, 2) = @areaCode AND RIGHT(N.NUMERO, 8) = @lastDigits
  )
ORDER BY F.CODCOLIGADA, F.CHAPA`;

export const RM_QUERIES = {
  accessCheck: {
    text: ACCESS_CHECK,
    parameters: {
      permission1: 'varchar16',
      permission2: 'varchar16',
      permission3: 'varchar16',
      permission4: 'varchar16',
      permission5: 'varchar16',
    },
  },
  vacationPeriods: {
    text: VACATION_PERIODS,
    parameters: { companyCode: 'int', employeeNumber: 'varchar16' },
  },
  benefits: {
    text: BENEFITS,
    parameters: { companyCode: 'int', employeeNumber: 'varchar16' },
  },
  payment: {
    text: PAYMENT,
    parameters: { companyCode: 'int', employeeNumber: 'varchar16' },
  },
  thirteenthSalary: {
    text: THIRTEENTH_SALARY,
    parameters: { companyCode: 'int', employeeNumber: 'varchar16' },
  },
  registration: {
    text: REGISTRATION,
    parameters: { areaCode: 'varchar16', lastDigits: 'varchar16' },
  },
  employmentLinks: {
    text: EMPLOYMENT_LINKS,
    parameters: { areaCode: 'varchar16', lastDigits: 'varchar16', birthDate: 'date', cpfPrefix: 'varchar16' },
  },
} as const satisfies Record<string, CatalogQuery>;

export type RmQueryName = keyof typeof RM_QUERIES;

/** Valores de uma consulta: exatamente os parâmetros dela, cada um no seu tipo */
export type RmQueryValues<Name extends RmQueryName> = {
  [Key in keyof (typeof RM_QUERIES)[Name]['parameters']]: (typeof RM_QUERIES)[Name]['parameters'][Key] extends 'int'
    ? number
    : string;
};
