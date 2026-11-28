package com.github.marcel615.askteacher.architecture;

import com.github.marcel615.askteacher.AskteacherApplication;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

class ArchitectureTest {
    private static final String ROOT = AskteacherApplication.class.getPackageName();
    private static final String CONTROLLER = ROOT + ".domain..controller..";
    private static final String SERVICE = ROOT + ".domain..service..";
    private static final String REPOSITORY = ROOT + ".domain..repository..";
    private static final String ENTITY = ROOT + "..entity..";
    private static final JavaClasses PRODUCTION_CLASSES = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages(ROOT);

    @Test
    void controllersUseServicesInsteadOfPersistence() {
        noClasses().that().resideInAPackage(CONTROLLER)
                .should().dependOnClassesThat().resideInAnyPackage(REPOSITORY, ENTITY,
                        "org.springframework.data.repository..", "jakarta.persistence..")
                .allowEmptyShould(false)
                .check(PRODUCTION_CLASSES);
    }

    @Test
    void servicesAndRepositoriesDoNotDependOnControllers() {
        noClasses().that().resideInAnyPackage(SERVICE, REPOSITORY)
                .should().dependOnClassesThat().resideInAPackage(CONTROLLER)
                .allowEmptyShould(false)
                .check(PRODUCTION_CLASSES);
    }

    @Test
    void entitiesDoNotDependOnApplicationLayers() {
        noClasses().that().resideInAPackage(ENTITY)
                .should().dependOnClassesThat().resideInAnyPackage(CONTROLLER, SERVICE, REPOSITORY,
                        ROOT + ".domain..dto..", "org.springframework.web..")
                .allowEmptyShould(false)
                .check(PRODUCTION_CLASSES);
    }
}
