/** Node CommonJS binding. The browser leaves `module` undeclared; `typeof module` is safe there. */
declare var module: { exports: any } | undefined;
